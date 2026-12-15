import 'server-only';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '@/features/auth/model/session';
import { identity } from '@/features/auth/model/access';
import { hasGrant } from '@/features/auth/model/grants';
import { DomainError } from '@/shared/server/errors';
import { sharePointList } from '@/shared/server/sharepoint/client';
import { condition, type Fields, type ListItem } from '@/shared/server/sharepoint/graph';
import { bounded, one } from '@/shared/server/sharepoint/list-queries';
import { audit, insert, patch, requireWrites } from '@/shared/server/sharepoint/writes';
import { beginSourceUpload, readImportPayload } from '@/shared/server/sharepoint/documents';
import { accountingColumns, commonColumns, technicalColumns, type Source } from './workbook';
import { fileLimit } from './limits';

export type ImportBatch = {
  id: string; source: Source; filename: string; state: string; sheet: string | null; resumable: boolean;
  revision: number; error: string | null; created_at: string; object_key: string;
  headers: string[]; mapping: Record<string,string> | null; row_count: number; pending: number;
  applied: number; failed: number; deferred: number; skipped: number; open_issues: number;
};
export type ImportRow = {
  id: string; batch_id: string; row_number: number; raw: unknown; normalized: Record<string,unknown>;
  classification: string; decision: string; state: string; reason: string | null; note: string | null;
  asset_id: string | null; current: Record<string,unknown> | null; candidates: { id: string; name: string; code: string | null }[] | null;
};
const sourceSchema = z.enum(['accounting','technical']);
const uploadSchema = z.strictObject({
  source:sourceSchema,filename:z.string().trim().max(200).regex(/^[^/\\]+\.(csv|xlsx)$/i),
  checksum:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().min(1).max(fileLimit),
});
const batchesList = 'ImportBatches';
export const rowsList = (source: Source) => source==='accounting' ? 'FinanceImportRows' : 'TechnicalImportRows';
export const json = <T>(value: unknown, fallback: T):T => typeof value==='string' && value ? JSON.parse(value) as T : fallback;
export const leaseActive = (f: Fields) => Boolean(f.LeaseOwner && Date.parse(String(f.LeaseUntil))>Date.now());
export const asText = (value: unknown) => typeof value==='string' ? value : null;
export const batchPageSize = 100;
export const openIssue = ({fields}: ListItem) => fields.Decision==='review' && ['pending','failed'].includes(String(fields.State));

export function batchValues(f: Fields): ImportBatch {
  const counts = json<Record<string,number>>(f.Counts,{});
  return {id:String(f.BatchGuid),source:sourceSchema.parse(f.Source),filename:String(f.OriginalFilename),state:String(f.State),
    sheet:asText(f.SheetName),resumable:!!(f.ApprovedByGuid && f.ConfirmedByGuid),revision:Number(f.Revision ?? 0),error:asText(f.PublicError),created_at:String(f.Created ?? ''),
    object_key:String(f.SourceDocumentId),headers:json(f.Headers,[]),mapping:json(f.Mapping,null),
    row_count:counts.row_count ?? 0,pending:counts.pending ?? 0,applied:counts.applied ?? 0,failed:counts.failed ?? 0,
    deferred:counts.deferred ?? 0,skipped:counts.skipped ?? 0,open_issues:counts.open_issues ?? 0};
}

async function access(actor: Actor) {
  const {user,grants} = await identity(actor);
  return {user,grants,admin:hasGrant(grants,'admin'), owns:(source:Source)=>hasGrant(grants,source),
    rows:(source:Source)=>hasGrant(grants,source) || (hasGrant(grants,'admin') && (source==='technical' || grants.some((grant)=>grant.role_id==='financial_read' && grant.department_id===null)))};
}

export async function prepareUpload(actor: Actor, input: unknown) {
  const data = uploadSchema.parse(input);
  const session = await access(actor);
  if (!session.user || (!session.admin && !session.owns(data.source))) throw new DomainError('Source access is required.',403);
  await requireWrites();
  const id = randomUUID();
  const filename = id+(/\.xlsx$/i.test(data.filename)?'.xlsx':'.csv');
  const upload = await beginSourceUpload(data.source,filename);
  await insert(batchesList,{Title:id,BatchGuid:id,Source:data.source,FileDigest:data.checksum,ByteSize:data.bytes,
    OriginalFilename:data.filename,SourceDocumentId:filename,State:'uploaded',Revision:0,UploadedByGuid:session.user.id,Counts:'{}'});
  await audit({actor:session.user.id,roles:session.grants.map((grant)=>grant.role_id),action:'import.upload',domain:'imports',
    target:id,after:{source:data.source}});
  return {id,uploadUrl:upload.uploadUrl};
}

export async function listImports(actor: Actor, onlyIssues: boolean) {
  const session = await access(actor);
  if (!session.user || (!session.admin && !session.owns('accounting') && !session.owns('technical'))) return [];
  const {graph,id,fields} = sharePointList(batchesList);
  const sources = sourceSchema.options.filter((source)=>session.owns(source));
  const pages = session.admin ? [await graph.recent(id,fields)] :
    await Promise.all(sources.map((source)=>graph.recent(id,fields,condition('Source','eq',source))));
  return pages.flatMap((page)=>page.value.map(({fields})=>batchValues(fields)))
    .filter((batch)=>!onlyIssues || batch.open_issues>0).sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,100);
}

export async function importRows(item: ListItem, start: number, limit: number, test: (row:ListItem)=>boolean = ()=>true) {
  const batch = batchValues(item.fields);
  const preview = asText(item.fields.PreviewKey);
  if (!preview || !batch.row_count) return [];
  const list = rowsList(batch.source);
  const results: ListItem[] = [];
  for (let page=0;page<Math.ceil(batch.row_count/batchPageSize) && results.length<limit;page++) {
    const rows = await bounded(list,condition('BatchPageKey','eq',preview+':'+page),batchPageSize);
    results.push(...rows.filter((row)=>Number(row.fields.RowNumber)>start && test(row))
      .sort((a,b)=>Number(a.fields.RowNumber)-Number(b.fields.RowNumber)));
  }
  return results.slice(0,limit);
}

export async function importDetail(actor: Actor,id: string,start: number,issuesOnly: boolean, all = false) {
  const session = await access(actor);
  const item = await one(batchesList,'BatchGuid',id);
  if (!item || !session.user) return null;
  const batch = batchValues(item.fields);
  if (!session.admin && !session.owns(batch.source)) return null;
  if (!session.rows(batch.source)) {
    if (all) return null;
    return {batch:{...batch,headers:[],mapping:null},rows:[] as ImportRow[]};
  }
  const selected = await importRows(item,start,all ? 25000 : 31,all
    ? (row)=>openIssue(row) || ['deferred','failed'].includes(String(row.fields.State))
    : issuesOnly ? openIssue : undefined);
  const rows:ImportRow[] = await Promise.all(selected.map(async ({fields:r})=>({id:String(r.RowGuid),batch_id:id,row_number:Number(r.RowNumber),
    raw:all ? null : typeof r.PayloadDocumentId==='string' && r.PayloadDocumentId ? await readImportPayload(batch.source,r.PayloadDocumentId) : json(r.RawValues,null),normalized:json(r.NormalizedValues,{}),classification:String(r.Classification),
    decision:String(r.Decision),state:String(r.State),reason:asText(r.Resolution),note:asText(r.Note),
    asset_id:asText(r.AssetGuid),current:json(r.CurrentValues,null),candidates:json(r.Candidates,null)})));
  return {batch,rows};
}

export function summarize(rows: ListItem[]) {
  const counts = {row_count:rows.length,open_issues:rows.filter(openIssue).length,pending:0,applied:0,failed:0,deferred:0,skipped:0};
  for (const {fields} of rows) {
    const state = String(fields.State);
    if (['pending','applied','failed','deferred','skipped'].includes(state)) counts[state as 'pending']++;
  }
  return JSON.stringify(counts);
}

export async function importCommand(actor: Actor, action: string, p: Record<string,unknown>) {
  const id = z.uuid().parse(p.id);
  const session = await access(actor);
  let item = await one(batchesList,'BatchGuid',id);
  if (!item || !session.user) throw new DomainError('Import is unavailable.',404);
  const batch = batchValues(item.fields);
  if (!session.admin && !session.owns(batch.source)) throw new DomainError('Import is unavailable.',404);
  await requireWrites();
  if (leaseActive(item.fields)) throw new DomainError('This import is being updated. Try again shortly.',409);
  if ((action==='inspect' || action==='map' || action==='resolve') && !session.rows(batch.source)) {
    throw new DomainError('Source row access is required.',403);
  }
  const perform = async ()=>{
    switch (action) {
      case 'inspect':
      case 'map': {
        if (!['uploaded','failed','review'].includes(batch.state) || item!.fields.ConfirmedByGuid || batch.applied>0 || (action==='inspect' && batch.row_count)) {
          throw new DomainError('This batch cannot be remapped or inspected.');
        }
        const mapping = action==='map' ? z.record(z.string(),z.string()).parse(p.mapping) : null;
        const supported = new Set<string>([...commonColumns,...(batch.source==='accounting'?accountingColumns:technicalColumns)]);
        if (mapping && ((!mapping.code && !mapping.serial) || Object.keys(mapping).some((key)=>!supported.has(key)))) {
          throw new DomainError('Map at least the asset code or serial number.');
        }
        return {State:'parsing',Mapping:mapping ? JSON.stringify(mapping) : null,SheetName:p.sheet ?? null,Counts:'{}',
          PreviewKey:randomUUID(),CursorRow:0,Attempts:0,PublicError:null,ApprovedByGuid:null,ConfirmedByGuid:null,Revision:batch.revision+1};
      }
      case 'resolve': {
        if (!['review','complete'].includes(batch.state)) throw new DomainError('The batch is not open for review.');
        const row = await one(rowsList(batch.source),'RowGuid',z.uuid().parse(p.record_id));
        if (!row || !String(row.fields.BatchRowKey).startsWith(String(item!.fields.PreviewKey)+':') || row.fields.State==='applied') {
          throw new DomainError('Row is unavailable or already applied.');
        }
        const decision = z.enum(['create','apply','skip','defer']).parse(p.decision);
        const normalized = json<Fields>(row.fields.NormalizedValues,{});
        if (['apply','create'].includes(decision) && row.fields.Classification==='invalid') throw new DomainError('Correct invalid values in the source workbook.');
        if (decision==='create' && (!normalized.name || !normalized.department_id || !normalized.category_id)) {
          throw new DomainError('Creation requires equipment name, department, and category.');
        }
        const targetId = p.asset_id ?? row.fields.AssetGuid;
        const target = decision==='apply' && targetId ? await one('Assets','AssetGuid',z.uuid().parse(targetId)) : null;
        if (decision==='apply' && (!target || target.fields.ArchivedAt || target.fields.PendingOperationGuid)) {
          throw new DomainError('Choose an active target asset.');
        }
        const current = target ? await one(batch.source==='accounting'?'AssetFinance':'AssetTechnical','AssetGuid',String(targetId)) : null;
        if (row.fields.ApplyPlan) throw new DomainError('A partially applied row requires administrator reconciliation.');
        await patch(rowsList(batch.source),row,{Decision:decision,State:'pending',Resolution:p.reason,ResolvedByGuid:session.user!.id,
          ResolvedAt:new Date().toISOString(),AssetGuid:target ? targetId : null,AssetVersion:target?.fields.DomainVersion ?? null,
          FieldVersion:current?.fields.DomainVersion ?? 0});
        return {State:'review',Counts:summarize(await importRows(item!,0,25000)),Revision:batch.revision+1,
          ApprovedByGuid:null,ConfirmedByGuid:null,CursorRow:0};
      }
      case 'approve':
        if (!session.owns(batch.source)) throw new DomainError('Department approval is required.',403);
        if (p.revision!==batch.revision || batch.state!=='review' || (await importRows(item!,0,1,openIssue)).length) {
          throw new DomainError('Resolve outstanding rows and approve the current preview.',409);
        }
        return {State:'approved',ApprovedByGuid:session.user!.id};
      case 'retry':
        if (!session.admin || batch.state!=='failed' || !item!.fields.ApprovedByGuid || !item!.fields.ConfirmedByGuid) {
          throw new DomainError('Only an administrator can resume a failed, confirmed import.',403);
        }
        return {State:'queued',Attempts:0,PublicError:null};
      case 'confirm':
        if (!session.admin) throw new DomainError('Administrator confirmation is required.',403);
        if (p.revision!==batch.revision || batch.state!=='approved' || !item!.fields.ApprovedByGuid) {
          throw new DomainError('Department approval of the current preview is required.',409);
        }
        return {State:'queued',ConfirmedByGuid:session.user!.id,Attempts:0,CursorRow:0,PublicError:null};
      default: throw new DomainError('Unknown import action.');
    }
  };
  // Acquire an ETag-protected lease before changing any rows or their approved revision.
  const lease = randomUUID();
  await patch(batchesList,item,{LeaseOwner:lease,LeaseUntil:new Date(Date.now()+300_000).toISOString()});
  item = await one(batchesList,'BatchGuid',id);
  if (!item || item.fields.LeaseOwner!==lease) throw new DomainError('This import changed. Reload and try again.',409);
  try {
    if (action==='resolve') {
      if (!['review','complete'].includes(batch.state)) throw new DomainError('The batch is not open for review.');
      // Invalidate the approved revision before the row can change, even if finalizing its counts fails.
      await patch(batchesList,item,{State:'review',Revision:batch.revision+1,ApprovedByGuid:null,ConfirmedByGuid:null,CursorRow:0});
      const refreshed = await one(batchesList,'BatchGuid',id);
      if (!refreshed || refreshed.fields.LeaseOwner!==lease) throw new DomainError('This import changed. Reload and try again.',409);
      item = refreshed;
    }
    const fields = await perform();
    await patch(batchesList,item,{...fields,LeaseOwner:null,LeaseUntil:null});
  } catch (error) {
    await patch(batchesList,item,{LeaseOwner:null,LeaseUntil:null}).catch(()=>undefined);
    throw error;
  }
  await audit({actor:session.user.id,roles:session.grants.map((grant)=>grant.role_id),action:'import.'+action,domain:'imports',target:id});
  return {id};
}

export function mapInput(source: Source, form: FormData) {
  const mapping: Record<string,string> = {};
  for (const field of [...commonColumns,...(source==='accounting'?accountingColumns:technicalColumns)]) {
    const value = form.get('map_'+field);
    if (typeof value==='string' && value.trim()) mapping[field] = z.string().max(8000).parse(value);
  }
  if (!mapping.code && !mapping.serial) throw new DomainError('Map at least the asset code or serial number.');
  return mapping;
}

export function cronAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(request.headers.get('authorization') ?? '');
  return expected.length===supplied.length && timingSafeEqual(expected,supplied);
}
