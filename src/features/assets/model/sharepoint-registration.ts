import { createHash } from 'node:crypto';
import { normalizeCode } from '../../../shared/server/sharepoint/codec.ts';
import { GraphError, type Fields, type ListItem } from '../../../shared/server/sharepoint/graph.ts';

type RegistrationResource = 'Assets'|'AssetCodes'|'AuditEvents'|'Operations'|'Departments'|'EquipmentCategories';
export interface RegistrationStore {
  get(list: RegistrationResource, key: string, value: string): Promise<ListItem | undefined>;
  insert(list: RegistrationResource, fields: Fields): Promise<ListItem>;
  patch(list: RegistrationResource, item: ListItem, fields: Fields): Promise<unknown>;
}
type Registration = {
  name: string; code: string | null; department_id: string; category_id: string;
  brand?: string | null; model?: string | null; serial?: string | null; description?: string | null;
};

export class RegistrationConflict extends Error {}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function stableGuid(seed: string) {
  const hex = digest(seed);
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
}

async function ensure(store: RegistrationStore, list: RegistrationResource, key: string, value: string, fields: Fields) {
  const existing = await store.get(list,key,value);
  if (existing) return existing;
  try { return await store.insert(list,fields); }
  catch (error) {
    // A unique-key conflict or a lost response can mean this insert already succeeded.
    const reconciled = await store.get(list,key,value);
    if (!reconciled) throw error;
    return reconciled;
  }
}

export async function registerSharePointAsset(store: RegistrationStore, actor: {id:string;roles:string[]},
  input: Registration, requestKey: string, legacyReason?: string) {
  const code = input.code ? normalizeCode(input.code) : null;
  const name = input.name.trim();
  if ((!code && !legacyReason?.trim()) || (code?.length ?? 0)>255 || !name || normalizeCode(name).length>255 || normalizeCode(input.serial ?? '').length>255) {
    throw new RegistrationConflict('Asset identity exceeds SharePoint column limits.');
  }
  if (!actor.roles.some((role) => role==='accounting' || role==='technical')) {
    throw new RegistrationConflict('Accounting or Technical Support access is required.');
  }
  const [dept,category,freeze] = await Promise.all([
    store.get('Departments','DepartmentGuid',input.department_id),
    store.get('EquipmentCategories','CategoryGuid',input.category_id),
    store.get('Operations','OperationKey','control:write-freeze'),
  ]);
  if (freeze?.fields.State !== 'complete') throw new RegistrationConflict('Asset registration is paused.');
  if (dept?.fields.Active!==true || category?.fields.Active!==true) {
    throw new RegistrationConflict('Choose an active department and equipment category.');
  }
  const key = `register:${actor.id}:${requestKey}`;
  const op = stableGuid(key);
  const id = stableGuid(key+':asset');
  const payload = digest([name,input.code,input.department_id,input.category_id,input.brand ?? null,
    input.model ?? null,input.serial ?? null,input.description ?? null,...(legacyReason ? [legacyReason] : [])]);
  const receipt = await ensure(store,'Operations','OperationKey',key,{
    Title:key,OperationGuid:op,OperationKey:key,Kind:'command',State:'prepared',ActorGuid:actor.id,
    AssetGuid:id,PayloadDigest:payload,Step:0,Attempts:0,
  });
  if (receipt.fields.PayloadDigest !== payload || receipt.fields.ActorGuid !== actor.id || receipt.fields.OperationGuid !== op) {
    throw new RegistrationConflict('This idempotency key is bound to another request.');
  }
  if (receipt.fields.State === 'complete') return {id};
  const reservation = code ? await ensure(store,'AssetCodes','NormalizedCode',code,{
    Title:input.code,NormalizedCode:code,DisplayCode:input.code,AssetGuid:id,IssuedAt:new Date().toISOString(),
    ReservationStatus:'reserved',OperationGuid:op,
  }) : null;
  if (reservation && (reservation.fields.AssetGuid !== id || reservation.fields.OperationGuid !== op)) {
    throw new RegistrationConflict('This asset code is already reserved.');
  }
  const queryBucket = String(parseInt(id.slice(-2),16)%32).padStart(2,'0');
  const asset = await ensure(store,'Assets','AssetGuid',id,{
    Title:name,AssetGuid:id,AssetName:name,NameSearch:normalizeCode(name),DepartmentGuid:input.department_id,
    CategoryGuid:input.category_id,Brand:input.brand ?? null,Model:input.model ?? null,SerialNumber:input.serial ?? null,
    SerialSearch:input.serial ? normalizeCode(input.serial) : null,Description:input.description ?? null,
    Lifecycle:'registered',CurrentCodeNorm:code,QueryBucket:queryBucket,DepartmentBucket:input.department_id+':'+queryBucket,
    Incomplete:true,OpenMaintenance:false,Unavailable:false,DomainVersion:1,PendingOperationGuid:op,CreatedByGuid:actor.id,
  });
  if (asset.fields.PendingOperationGuid !== op && asset.fields.LastOperationGuid !== op) {
    throw new RegistrationConflict('This asset requires administrator reconciliation.');
  }
  const occurredAt = new Date().toISOString();
  const day = occurredAt.slice(0,10);
  const eventKey = op+':0';
  await ensure(store,'AuditEvents','EventKey',eventKey,{
    Title:'Asset registered',EventGuid:stableGuid(eventKey),EventKey:eventKey,AssetGuid:id,
    HistoryBucket:id+':'+day.slice(0,7),TimeBucket:day+':'+queryBucket,ActorGuid:actor.id,
    ActorRoles:JSON.stringify(actor.roles),DepartmentGuid:input.department_id,Domain:'shared',
    Action:'asset.register',TargetGuid:id,OperationGuid:op,OccurredAt:occurredAt,
    AfterValues:JSON.stringify({id,name,code:input.code,category_id:input.category_id,department_id:input.department_id,legacy_reason:legacyReason}),
  });
  async function patchOrRecheck(list: RegistrationResource, item: ListItem, fields: Fields, field: string, value: string,
    applied: (row: ListItem) => boolean) {
    try { await store.patch(list,item,fields); }
    catch (error) {
      const candidate = await store.get(list,field,value);
      if (!candidate || !applied(candidate)) {
        if (error instanceof GraphError && error.status===412) throw new RegistrationConflict('This record changed. Retry this request.');
        throw error;
      }
    }
  }
  if (code && reservation && reservation.fields.ReservationStatus !== 'published') {
    await patchOrRecheck('AssetCodes',reservation,{ReservationStatus:'published'},'NormalizedCode',code,
      (row) => row.fields.OperationGuid === op && row.fields.ReservationStatus === 'published');
  }
  if (asset.fields.PendingOperationGuid === op) {
    await patchOrRecheck('Assets',asset,{PendingOperationGuid:null,LastOperationGuid:op},'AssetGuid',id,
      (row) => row.fields.LastOperationGuid === op && !row.fields.PendingOperationGuid);
  }
  await patchOrRecheck('Operations',receipt,{State:'complete',Step:4,CompletedAt:new Date().toISOString()},'OperationKey',key,
    (row) => row.fields.OperationGuid === op && row.fields.State === 'complete');
  return {id};
}
