import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { registerFromImport, runCommand } from '@/features/assets/model/assets';
import type { AssetCommand } from '@/features/assets/model/validation';
import { sharePointIdentity } from '@/features/auth/model/access';
import type { Actor } from '@/features/auth/model/session';
import { hasGrant } from '@/features/auth/model/grants';
import { DomainError } from '@/shared/server/errors';
import { markSourceClean, readSource, storeImportPayload } from '@/shared/server/sharepoint/documents';
import { fromMinorUnits, normalizeCode } from '@/shared/server/sharepoint/codec';
import { condition, GraphError, type Fields, type ListItem } from '@/shared/server/sharepoint/graph';
import { bounded, one } from '@/shared/server/sharepoint/list-queries';
import { audit, ensure, patch, requireWrites, stableGuid } from '@/shared/server/sharepoint/writes';
import { batchPageSize, batchValues, importRows, json, leaseActive, rowsList, summarize } from './imports';
import { mapWorkbook, readWorkbook, WorkbookError, type Source } from './workbook';

const list = 'ImportBatches';
const finance = {currency:'CurrencyCode',purchase_price:'PurchasePriceMinor',acquisition_date:'AcquisitionDateIso',supplier_id:'SupplierGuid',
  purchase_order:'PurchaseOrder',invoice:'Invoice',classification:'Classification',useful_life_months:'UsefulLifeMonths',
  salvage_value:'SalvageValueMinor',in_service_date:'InServiceDateIso'};
const technical = {condition:'Condition',operational_status:'OperationalStatus',specifications:'Specifications',warranty_start:'WarrantyStartIso',
  warranty_expires:'WarrantyExpiresIso',warranty_provider:'WarrantyProvider',remarks:'Remarks'};
type Step = { command:AssetCommand; payload:Fields; key:string; legacyReason?:string };
type ApplyPlan = { assetId:string; steps:Step[] };
const fingerprints = (source:Source)=>source==='accounting'?'FinanceImportFingerprints':'TechnicalImportFingerprints';
const domainList = (source:Source)=>source==='accounting'?'AssetFinance':'AssetTechnical';

function domain(source: Source, fields: Fields | undefined): Fields {
  if (!fields) return {};
  return Object.fromEntries(Object.entries(source==='accounting'?finance:technical).flatMap(([key,column])=>{
    const value = fields[column];
    if (value==null) return [];
    return [[key,key==='purchase_price' || key==='salvage_value' ? fromMinorUnits(value)
      : key==='specifications' ? json(value,{}) : value]];
  }));
}

async function scan(bytes: Buffer, checksum: string) {
  const endpoint = process.env.IMPORT_SCANNER_URL;
  const token = process.env.IMPORT_SCANNER_TOKEN;
  if (!endpoint || !token || new URL(endpoint).protocol !== 'https:') throw new WorkbookError('The secure file scanner is not configured.');
  const response = await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
    headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/octet-stream','X-File-SHA256':checksum},
    body:Uint8Array.from(bytes)});
  if (!response.ok) throw new Error('File scanning service unavailable');
  const result = z.object({status:z.enum(['clean','infected']),sha256:z.string()}).parse(await response.json());
  if (result.status!=='clean' || result.sha256!==checksum) throw new WorkbookError('The scanner did not approve this file.');
}

async function codes(list: string, pk: string) {
  return Object.fromEntries((await bounded(list,undefined,4500)).filter(({fields})=>fields.Active===true)
    .map(({fields})=>[normalizeCode(String(fields.Code)),String(fields[pk])]));
}

async function preview(item: ListItem, deadline: number): Promise<Fields> {
  const f = item.fields;
  const batch = batchValues(f);
  const bytes = await readSource(batch.source,batch.object_key,Number(f.ByteSize));
  if (bytes.length!==f.ByteSize || createHash('sha256').update(bytes).digest('hex')!==f.FileDigest) {
    throw new WorkbookError('The uploaded file differs from its registration.');
  }
  if (f.ScanState!=='clean') {
    await scan(bytes,String(f.FileDigest));
    await markSourceClean(batch.source,batch.object_key,{id:batch.id,filename:batch.filename,checksum:String(f.FileDigest)});
  }
  const workbook = await readWorkbook(bytes,batch.filename,batch.sheet);
  const approved = {ScanState:'clean',Headers:JSON.stringify(workbook.headers)};
  if (!batch.mapping) return {...approved,State:'uploaded'};
  const [departments,categories,suppliers,employees,locations] = await Promise.all([
    codes('Departments','DepartmentGuid'),codes('EquipmentCategories','CategoryGuid'),
    batch.source==='accounting' ? codes('Suppliers','SupplierGuid') : {},
    batch.source==='technical' ? codes('Employees','EmployeeGuid') : {},
    batch.source==='technical' ? codes('Locations','LocationGuid') : {},
  ]);
  const rows = mapWorkbook(workbook,batch.mapping,batch.source,{departments,categories,suppliers,employees,locations});
  const frequencies = new Map<string,number>();
  for (const row of rows) {
    const code = normalizeCode(String(row.normalized.code ?? ''));
    if (code) frequencies.set(code,(frequencies.get(code) ?? 0)+1);
  }
  let cursor = Number(f.CursorRow ?? 0);
  const previewKey = String(f.PreviewKey);
  const rowList = rowsList(batch.source);
  do {
    const chunk = rows.slice(cursor,cursor+8);
    await Promise.all(chunk.map(async (row,offset)=>{
      const key = previewKey+':'+row.row_number;
      const code = row.normalized.code ? normalizeCode(String(row.normalized.code)) : '';
      const [prior,alias,candidates] = await Promise.all([
        one(fingerprints(batch.source),'FingerprintKey',batch.source+':'+row.fingerprint),
        code ? one('AssetCodes','NormalizedCode',code) : null,
        row.normalized.serial ? bounded('Assets',condition('SerialSearch','eq',normalizeCode(String(row.normalized.serial))),100) : [],
      ]);
      let asset = alias?.fields.ReservationStatus==='published' && alias.fields.AssetGuid
        ? await one('Assets','AssetGuid',String(alias.fields.AssetGuid)) : null;
      if (asset?.fields.CanonicalAssetGuid) asset = await one('Assets','AssetGuid',String(asset.fields.CanonicalAssetGuid));
      const current = asset ? await one(domainList(batch.source),'AssetGuid',String(asset.fields.AssetGuid)) : null;
      const fields = asset?.fields;
      const currentDomain = domain(batch.source,current?.fields);
      const conflicts = fields && (fields.ArchivedAt || fields.PendingOperationGuid ||
        [['name','AssetName'],['serial','SerialNumber'],['brand','Brand'],['model','Model'],['department_id','DepartmentGuid'],
          ['category_id','CategoryGuid']].some(([key,col])=>row.normalized[key]!=null && fields[col]!=null &&
          String(row.normalized[key]).toLowerCase()!==String(fields[col]).toLowerCase()) ||
        Object.entries(row.normalized.domain as Fields).some(([key,value])=>currentDomain[key]!=null && String(currentDomain[key])!==String(value)) ||
        (!!row.normalized.placement && !!fields.CurrentAssignmentGuid &&
          ((row.normalized.placement as Fields).location_id!==fields.CurrentLocationGuid ||
           (row.normalized.placement as Fields).employee_id!==(fields.CurrentEmployeeGuid ?? null))));
      const priorBalance = fields && row.normalized.balance ?
        (await bounded('FinancialBalances',condition('AssetGuid','eq',String(fields.AssetGuid))))
          .some(({fields})=>fields.AsOfDateIso===(row.normalized.balance as Fields).as_of) : false;
      const visible = candidates.filter(({fields})=>!fields.ArchivedAt && !fields.PendingOperationGuid);
      const classification = row.error ? 'invalid' : prior?.fields.State==='complete' || (frequencies.get(code) ?? 0)>1 ? 'duplicate'
        : conflicts || priorBalance ? 'conflict' : asset ? 'matched' : visible.length ? 'conflict' : !code ? 'missing_identifier' : batch.source+'_only';
      const decision = classification==='matched' ? 'apply'
        : classification===batch.source+'_only' && row.normalized.name && row.normalized.department_id && row.normalized.category_id ? 'create' : 'review';
      const rowGuid = stableGuid(key);
      const raw = JSON.stringify(row.raw);
      const document = raw.length>30000 ? await storeImportPayload(batch.source,rowGuid,batch.id,raw) : null;
      await ensure(rowList,'BatchRowKey',key,{Title:key,RowGuid:rowGuid,BatchPageKey:previewKey+':'+Math.floor((cursor+offset)/batchPageSize),
        BatchRevisionKey:previewKey,BatchGuid:batch.id,Fingerprint:row.fingerprint,RowNumber:row.row_number,RawValues:document ? null : raw,PayloadDocumentId:document,
        NormalizedValues:JSON.stringify(row.normalized),Classification:classification,Decision:decision,State:'pending',Note:row.error ?? null,
        AssetGuid:fields?.AssetGuid ?? null,AssetVersion:fields?.DomainVersion ?? null,FieldVersion:current?.fields.DomainVersion ?? 0,
        CurrentValues:fields ? JSON.stringify({name:fields.AssetName,code:fields.CurrentCodeNorm,domain:currentDomain}) : null,
        Candidates:JSON.stringify(visible.slice(0,10).map(({fields})=>({id:fields.AssetGuid,name:fields.AssetName,code:fields.CurrentCodeNorm})))});
    }));
    cursor += chunk.length;
  } while (cursor<rows.length && Date.now()<deadline);
  const partial = {...approved,CursorRow:cursor};
  if (cursor<rows.length) return partial;
  const staged = await importRows({...item,fields:{...f,Counts:JSON.stringify({row_count:rows.length})}},0,25000);
  if (staged.length!==rows.length) throw new Error('Import preview has missing rows');
  return {...partial,State:'review',Counts:summarize(staged),CursorRow:0};
}

async function applicationActor(userId: unknown, role: string) {
  if (typeof userId!=='string') return null;
  const user = await one('Users','UserGuid',userId);
  const [tenant,subject] = String(user?.fields.EntraIdentityKey ?? '').split(':');
  if (tenant!==process.env.ENTRA_TENANT_ID?.toLowerCase() || !subject || !user?.fields.Active) return null;
  const {grants} = await sharePointIdentity(tenant,subject);
  return hasGrant(grants,role) ? {tenant,subject} : null;
}

async function makePlan(row: ListItem, source: Source, owner: string): Promise<ApplyPlan> {
  const r = row.fields;
  const value = json<Fields>(r.NormalizedValues,{});
  const creation = r.Decision==='create';
  if (!creation && r.Decision!=='apply') throw new DomainError('Choose a row decision.');
  const key = (part:string)=>stableGuid(String(r.RowGuid)+':'+part);
  const assetId = creation ? stableGuid('register:'+owner+':'+key('register')+':asset') : z.uuid().parse(r.AssetGuid);
  const steps:Step[] = [];
  const push = (command:AssetCommand,payload:Fields)=>steps.push({command,payload,key:key(command+':'+steps.length)});
  const current = creation ? null : await one('Assets','AssetGuid',assetId);
  const stored = creation ? null : await one(domainList(source),'AssetGuid',assetId);
  if (!creation && (!current || current.fields.PendingOperationGuid || current.fields.ArchivedAt ||
      Number(current.fields.DomainVersion)!==Number(r.AssetVersion) ||
      Number(stored?.fields.DomainVersion ?? 0)!==Number(r.FieldVersion))) {
    throw new DomainError('The target changed after preview. Review the row again.',409);
  }
  let version = Number(current?.fields.DomainVersion ?? 1);
  if (creation) steps.push({command:'register',key:key('register'),legacyReason:value.code ? undefined : String(r.Resolution ?? ''),payload:Object.fromEntries(
    ['code','name','serial','brand','model','description','department_id','category_id'].map((field)=>[field,value[field] ?? null]))});
  const proposed = (value.domain ?? {}) as Fields;
  if (Object.keys(proposed).length || value.balance) {
    push(source==='accounting'?'finance':'technical',{...domain(source,stored?.fields),...proposed,id:assetId,version:Number(r.FieldVersion ?? 0)});
    version++;
  }
  if (value.balance) {
    if ((await bounded('FinancialBalances',condition('AssetGuid','eq',assetId)))
      .some(({fields})=>fields.AsOfDateIso===(value.balance as Fields).as_of)) throw new DomainError('An opening balance already exists on this date.');
    push('balance',{...value.balance,id:assetId});
    version++;
  }
  if (value.placement) {
    const placement = value.placement as Fields;
    let lifecycle = String(current?.fields.Lifecycle ?? 'registered');
    if (!current || placement.location_id!==current.fields.CurrentLocationGuid || placement.employee_id!==(current.fields.CurrentEmployeeGuid ?? null)) {
      const movement = {id:assetId,department_id:value.department_id ?? current?.fields.DepartmentGuid,location_id:placement.location_id,
        employee_id:placement.employee_id,reason:'Approved workbook placement'};
      if (lifecycle==='registered') {
        push('move',{...movement,version:version++,employee_id:null,movement:'stock'});
        lifecycle = 'inventory';
      }
      if (placement.employee_id) push('move',{...movement,version,movement:'assign'});
      else if (current?.fields.Lifecycle!=='registered' && current) {
        push('move',{...movement,version,movement:lifecycle==='deployed'?'return':'stock'});
      }
    }
  }
  return {assetId,steps};
}

async function applyRow(row: ListItem, source: Source, actor: Actor, owner: string) {
  const collection = rowsList(source);
  const r = row.fields;
  if (r.Decision==='skip' || r.Decision==='defer') {
    await patch(collection,row,{State:r.Decision==='skip'?'skipped':'deferred'});
    return;
  }
  const key = source+':'+String(r.Fingerprint);
  let reservation = await ensure(fingerprints(source),'FingerprintKey',key,{
    Title:String(r.Fingerprint),RowGuid:r.RowGuid,State:'running',
  });
  if (reservation.fields.RowGuid!==r.RowGuid && reservation.fields.State==='complete') {
    await patch(collection,row,{State:'skipped',Note:'Previously applied source row'});
    return;
  }
  if (reservation.fields.RowGuid!==r.RowGuid && reservation.fields.State!=='failed') {
    throw new DomainError('Another batch is applying this source row. Retry after it finishes.',409);
  }
  if (reservation.fields.State==='failed') {
    await patch(fingerprints(source),reservation,{RowGuid:r.RowGuid,State:'running'});
    reservation = (await one(fingerprints(source),'FingerprintKey',key))!;
  }
  let plan = json<ApplyPlan|null>(r.ApplyPlan,null);
  try {
    if (!plan) {
      plan = await makePlan(row,source,owner);
      await patch(collection,row,{ApplyPlan:JSON.stringify(plan)});
      row = (await one(collection,'RowGuid',String(r.RowGuid)))!;
    }
  } catch (error) {
    if (!(error instanceof DomainError || error instanceof z.ZodError)) throw error;
    await patch(fingerprints(source),reservation,{State:'failed'});
    throw error;
  }
  for (const step of plan.steps) {
    if (step.command==='register' && step.legacyReason) await registerFromImport(actor,step.payload,step.key,step.legacyReason);
    else await runCommand(actor,step.command,step.payload,step.key);
  }
  if (reservation.fields.State!=='complete') await patch(fingerprints(source),reservation,{State:'complete'});
  await patch(collection,row,{State:'applied',AssetGuid:plan.assetId,Note:null});
}

async function apply(item:ListItem, deadline:number): Promise<Fields> {
  const f = item.fields;
  const batch = batchValues(f);
  const [owner,admin] = await Promise.all([applicationActor(f.ApprovedByGuid,batch.source),applicationActor(f.ConfirmedByGuid,'admin')]);
  if (!owner || !admin) return {State:'review',ApprovedByGuid:null,ConfirmedByGuid:null,PublicError:'Approval access changed. Approve again.'};
  const pending = await importRows(item,Number(f.CursorRow ?? 0),16,({fields})=>fields.State==='pending');
  let cursor = Number(f.CursorRow ?? 0);
  for (const row of pending) {
    try { await applyRow(row,batch.source,owner,String(f.ApprovedByGuid)); }
    catch (error) {
      if (!(error instanceof DomainError || error instanceof z.ZodError)) throw error;
      if (error instanceof DomainError && error.status===503) throw error;
      const latest = await one(rowsList(batch.source),'RowGuid',String(row.fields.RowGuid));
      if (!latest || latest.fields.ApplyPlan) throw error;
      await patch(rowsList(batch.source),latest,{State:'failed',Decision:'review',
        Note:error instanceof DomainError ? error.message : 'The row contains invalid values.'});
    }
    cursor = Number(row.fields.RowNumber);
    if (Date.now()>=deadline) break;
  }
  const remaining = await importRows(item,cursor,1,({fields})=>fields.State==='pending');
  if (remaining.length) return {CursorRow:cursor,Attempts:0};
  const rows = await importRows(item,0,25000);
  await audit({key:String(f.PreviewKey)+':finish:'+batch.revision,actor:String(f.ApprovedByGuid),roles:[batch.source],
    target:batch.id,action:'import.apply_finished',domain:'imports'});
  return {Counts:summarize(rows),State:rows.some(({fields})=>fields.State==='failed')?'review':'complete',CursorRow:0};
}

export async function runImportWorker() {
  await requireWrites();
  const jobs = (await Promise.all(['queued','parsing'].map((state)=>bounded(list,condition('State','eq',state),450)))).flat();
  const item = jobs.filter(({fields})=>!leaseActive(fields)).sort((a,b)=>String(a.fields.Modified).localeCompare(String(b.fields.Modified)))[0];
  if (!item) return false;
  const lease = randomUUID();
  try { await patch(list,item,{LeaseOwner:lease,LeaseUntil:new Date(Date.now()+300_000).toISOString()}); }
  catch (error) { if (error instanceof GraphError && error.status===412) return false; throw error; }
  const locked = await one(list,'BatchGuid',String(item.fields.BatchGuid));
  if (!locked || locked.fields.LeaseOwner!==lease) return false;
  let changes: Fields;
  try {
    const deadline = Date.now()+22_000;
    changes = locked.fields.State==='parsing' ? await preview(locked,deadline) : await apply(locked,deadline);
    changes.Attempts = 0;
  } catch (error) {
    const attempts = Number(locked.fields.Attempts ?? 0)+1;
    const immediate = error instanceof WorkbookError;
    console.error('SharePoint import failed',{batch:locked.fields.BatchGuid,attempts,type:error instanceof Error?error.name:'unknown'});
    changes = {Attempts:attempts,PublicError:immediate ? error.message : 'Import processing was interrupted. Contact IT support if it persists.',
      ...(immediate || attempts>=5 ? {State:'failed'} : {})};
  }
  await patch(list,locked,{...changes,LeaseOwner:null,LeaseUntil:null});
  return true;
}
