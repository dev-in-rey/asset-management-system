import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { GraphLists, type Fields } from '../src/shared/server/sharepoint/graph.ts';
import { getResource } from '../src/shared/server/sharepoint/schema.ts';

const scope = z.enum(['core','finance']);
const filename = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/);
const entry = z.object({
  list:z.string(),key:z.string(),fields:z.record(z.string(),z.unknown()),
});
const document = z.object({
  site:scope,path:z.string().min(1),name:filename,sha256:z.string().regex(/^[a-f0-9]{64}$/),
  fields:z.record(z.string(),z.unknown()),
});
const manifestSchema = z.strictObject({records:z.array(entry),files:z.array(document).default([])});
type Resource = ReturnType<typeof getResource>;
const sha = (bytes:Buffer) => createHash('sha256').update(bytes).digest('hex');

function validateFields(resource: Resource, fields: Fields) {
  const columns = new Map(resource.columns.map((column)=>[column.name,column]));
  for (const [name,value] of Object.entries(fields)) {
    if (name==='Title' && typeof value==='string' && value.length<=255) continue;
    const column = columns.get(name);
    if (!column) throw new Error(resource.urlName+' contains an unknown field '+name);
    if (value==null && !column.required) continue;
    const valid = column.kind==='boolean' ? typeof value==='boolean' :
      column.kind==='number' ? typeof value==='number' && Number.isFinite(value) :
      typeof value==='string' && (column.kind==='guid' ? z.uuid().safeParse(value).success :
        column.kind==='date' ? z.iso.date().safeParse(value).success :
        column.kind==='instant' ? z.iso.datetime({offset:true}).safeParse(value).success :
        column.kind==='minor' ? /^-?\d{1,18}$/.test(value) :
        column.kind==='choice' ? column.choices?.includes(value) :
        ['text','guid'].includes(column.kind) ? value.length<=255 : value.length<=60000);
    if (!valid) throw new Error(resource.urlName+'.'+name+' has an invalid value');
    if (column.kind==='json') JSON.parse(String(value));
  }
  for (const column of resource.columns) {
    if (column.required && column.defaultValue===undefined && (fields[column.name]==null || fields[column.name]==='')) {
      throw new Error(resource.urlName+'.'+column.name+' is required');
    }
  }
}

function config(site:'core'|'finance') {
  const prefix = site.toUpperCase();
  const siteId = z.string().regex(/^[a-zA-Z0-9.,_-]+$/).parse(process.env[`SPO_${prefix}_SITE_ID`]);
  const token = z.string().min(1).parse(process.env[`ITAMS_SCHEMA_${prefix}_TOKEN`]);
  const ids = z.record(z.string(),z.uuid()).parse(JSON.parse(process.env[`SPO_${prefix}_LIST_IDS`] ?? '{}'));
  return {graph:new GraphLists(siteId,async()=>token),ids};
}

function assertSame(resource: Resource, expected: Fields, actual: Fields) {
  const same = Object.entries(expected).every(([key,value])=>(actual[key] ?? null)===(value ?? null));
  if (!same) throw new Error(resource.urlName+' already has a conflicting record. Reconcile the target before retrying.');
}

async function main() {
  const [, , manifestPath, flag] = process.argv;
  if (!manifestPath || (flag!==undefined && flag!=='--apply') || process.argv.length>4) {
    throw new Error('Usage: sharepoint:cutover -- manifest.json [--apply]');
  }
  const manifest = manifestSchema.parse(JSON.parse((await readFile(manifestPath,'utf8')).replace(/^\uFEFF/,'')));
  const unique = new Set<string>();
  const counts = new Map<string,number>();
  for (const row of manifest.records) {
    const spec = getResource(row.list);
    if (spec.kind!=='list' || (row.list==='Operations' && (row.fields.OperationKey==='control:write-freeze' || row.fields.State!=='complete')) ||
        row.list==='CoreCommandPlans' || row.list==='FinanceCommandPlans') throw new Error('Cutover cannot alter workflow controls or command plans.');
    validateFields(spec,row.fields);
    if (!spec.columns.some((col)=>col.name===row.key && col.unique) || typeof row.fields[row.key]!=='string') {
      throw new Error(spec.urlName+' needs an indexed unique key.');
    }
    for (const column of spec.columns.filter((col)=>col.unique)) {
      const key = JSON.stringify([spec.urlName,column.name,String(row.fields[column.name]).toUpperCase()]);
      if (unique.has(key)) throw new Error(spec.urlName+' contains a duplicate '+column.name);
      unique.add(key);
    }
    counts.set(row.list,(counts.get(row.list) ?? 0)+1);
  }
  const directory = dirname(resolve(manifestPath));
  const fileKeys = new Set<string>();
  for (const file of manifest.files) {
    const spec = getResource(file.site==='core'?'ITAMSCoreDocuments':'ITAMSFinanceDocuments');
    validateFields(spec,file.fields);
    if (fileKeys.has(file.site+':'+file.name)) throw new Error('Duplicate destination document name.');
    fileKeys.add(file.site+':'+file.name);
    const path = resolve(directory,file.path);
    const info = await stat(path);
    if (!info.isFile() || info.size>20*1024*1024 || sha(await readFile(path))!==file.sha256 || file.fields.Digest!==file.sha256) {
      throw new Error('One source file differs from the cutover manifest.');
    }
  }
  process.stdout.write(JSON.stringify({apply:flag==='--apply',records:Object.fromEntries(counts),files:manifest.files.length})+'\n');
  if (flag!=='--apply') return;
  const clients = {core:config('core'),finance:config('finance')};
  function target(resource: Resource) {
    const {graph,ids} = clients[resource.site];
    const id = ids[resource.urlName];
    if (!id) throw new Error('Missing target ID for '+resource.urlName);
    return {graph,id};
  }
  const control = target(getResource('Operations'));
  if ((await control.graph.one(control.id,['State'],'OperationKey','control:write-freeze'))?.fields.State!=='prepared') {
    throw new Error('Place the target workspace in write freeze before cutover.');
  }
  // Compare every existing record before issuing writes, so a conflicting rerun stops early.
  const pending = [];
  for (const row of manifest.records) {
    const resource = getResource(row.list);
    const {graph,id} = target(resource);
    const existing = await graph.one(id,['Title',...resource.columns.map((column)=>column.name)],row.key,String(row.fields[row.key]));
    if (existing) assertSame(resource,row.fields,existing.fields);
    else pending.push({graph,id,fields:row.fields});
  }
  for (const file of manifest.files) {
    const spec = getResource(file.site==='core'?'ITAMSCoreDocuments':'ITAMSFinanceDocuments');
    const {graph,id} = target(spec);
    const bytes = await readFile(resolve(directory,file.path));
    if (sha(bytes)!==file.sha256) throw new Error('A source file changed during cutover.');
    const existing = await graph.downloadFile(id,file.name,bytes.length);
    if (existing && sha(existing)!==file.sha256) throw new Error('The target library has a file with conflicting content.');
    if (!existing) await graph.putFile(id,file.name,bytes);
    await graph.updateFileMetadata(id,file.name,file.fields);
  }
  for (const row of pending) await row.graph.create(row.id,row.fields);
  process.stdout.write('Cutover load finished. Reconcile the target before enabling writes.\n');
}

await main().catch((error:unknown)=>{
  // Avoid logging validation inputs, access tokens, source filenames, or record contents.
  process.stderr.write((error instanceof z.ZodError ? 'Manifest or connection configuration is invalid.'
    : error instanceof Error && error.name==='Error' && !('code' in error) ? error.message : 'Cutover failed.')+'\n');
  process.exitCode = 1;
});
