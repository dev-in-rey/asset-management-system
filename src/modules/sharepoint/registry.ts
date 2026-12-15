import 'server-only';
import { cache } from 'react';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import type { Actor } from '../auth';
import type { AssetRow, AuditRecord, DetailAsset, DomainRecord, Filters, Grant, HistoryRecord, Option } from '../assets';
import { DomainError } from '../database';
import { sharePointList } from './client';
import { fromMinorUnits, normalizeCode } from './codec';
import { condition, type Fields, type ListItem } from './graph';
import { assetReaders as readRoles, granted as has, canReadAsset, canReadFinancialAsset } from './policy';

const grantRoles = [...readRoles,'financial_read','export'];
const asText = (value: unknown) => typeof value === 'string' && value ? value : null;
const asNumber = (value: unknown) => typeof value === 'number' ? value : null;
const asBool = (value: unknown) => value === true;
const policyKey = (grants: Grant[]) => grants.map((grant) => grant.role_id + ':' + (grant.department_id ?? '*')).sort().join(',');

function jsonObject(value: unknown): Record<string, unknown> {
  const result = z.record(z.string(),z.unknown()).safeParse(typeof value === 'string' ? JSON.parse(value) : value);
  return result.success ? result.data : {};
}

async function one(list: string, field: string, value: string) {
  const {graph,id,fields} = sharePointList(list);
  return graph.one(id,fields,field,value);
}

async function bounded(list: string, filter?: string, limit = 500) {
  const {graph,id,fields} = sharePointList(list);
  const values: ListItem[] = [];
  let next: string | undefined;
  do {
    const page = await graph.page(id,fields,filter,next);
    values.push(...page.value);
    next = page['@odata.nextLink'];
    if (values.length > limit || (values.length === limit && next)) {
      throw new DomainError('This selection exceeds the interactive SharePoint read limit.',422);
    }
  } while (next);
  return values;
}

export const sharePointIdentity = cache(async (tenant: string, subject: string) => {
  const candidate = (await one('Users','EntraIdentityKey',`${tenant}:${subject}`))?.fields;
  if (candidate?.Active !== true || typeof candidate.UserGuid !== 'string' || !z.uuid().safeParse(candidate.UserGuid).success) {
    return { user: undefined, grants: [] as Grant[] };
  }
  const user = { id:candidate.UserGuid, name:String(candidate.DisplayName), email:String(candidate.Email) };
  const entries = await bounded('AccessGrants',condition('UserGuid','eq',user.id),100);
  const grants: Grant[] = entries.flatMap(({fields}) => {
    if (fields.Active !== true || typeof fields.Role !== 'string' || !grantRoles.includes(fields.Role)) return [];
    if (fields.DepartmentGuid != null && typeof fields.DepartmentGuid !== 'string') return [];
    const scope = asText(fields.DepartmentGuid);
    if (scope && (['admin','accounting','technical'].includes(fields.Role) || !z.uuid().safeParse(scope).success)) return [];
    return [{ role_id:fields.Role, department_id:scope }];
  });
  return { user, grants: grants.some((grant) => readRoles.includes(grant.role_id)) ? grants : [] };
});

async function access(actor: Actor) {
  if (!actor.tenant) throw new DomainError('A Microsoft organizational session is required.',401);
  const identity = await sharePointIdentity(actor.tenant,actor.subject);
  if (!identity.user || !identity.grants.length) throw new DomainError('Workspace access is unavailable.',403);
  return identity;
}

function assetVisible(fields: Fields, grants: Grant[]) {
  return canReadAsset(grants,asText(fields.DepartmentGuid),Boolean(fields.ArchivedAt));
}

function referenceLabel() {
  const labels = new Map<string, Promise<string | null>>();
  return (list: string, key: string, id: string | null) => {
    if (!id) return Promise.resolve(null);
    const cacheKey = list + ':' + id;
    let result = labels.get(cacheKey);
    if (!result) {
      result = one(list,key,id).then((row) => asText(row?.fields.Name));
      labels.set(cacheKey,result);
    }
    return result;
  };
}

export async function sharePointReferences(actor: Actor) {
  const {grants} = await access(actor);
  async function values(list: string, pk: string): Promise<Option[]> {
    return (await bounded(list)).map(({fields}) => ({
      id:String(fields[pk]), code:String(fields.Code), name:String(fields.Name), active:fields.Active === true,
      department_id:asText(fields.DepartmentGuid) ?? undefined, kind:asText(fields.Kind) ?? undefined,
      parent_id:asText(fields.ParentGuid) ?? undefined, spec_fields:jsonObject(fields.SpecificationSchema),
    })).sort((a,b) => a.name.localeCompare(b.name));
  }
  const [departments,categories,locations,employees,suppliers] = await Promise.all([
    values('Departments','DepartmentGuid'),values('EquipmentCategories','CategoryGuid'),values('Locations','LocationGuid'),
    has(grants,['admin','accounting','technical']) ? values('Employees','EmployeeGuid') : Promise.resolve([]),
    has(grants,['accounting']) ? values('Suppliers','SupplierGuid') : Promise.resolve([]),
  ]);
  return {departments:departments.filter((dept) => has(grants,readRoles,dept.id)),categories,locations,employees,suppliers};
}

async function registryRow(item: ListItem, grants: Grant[], label: ReturnType<typeof referenceLabel>): Promise<AssetRow> {
  const f = item.fields;
  const dept = String(f.DepartmentGuid);
  const normalizedCode = asText(f.CurrentCodeNorm);
  const [category,department,location,employee,code] = await Promise.all([
    label('EquipmentCategories','CategoryGuid',asText(f.CategoryGuid)),
    label('Departments','DepartmentGuid',dept),
    label('Locations','LocationGuid',asText(f.CurrentLocationGuid)),
    has(grants,['admin','accounting','technical'],dept) ? label('Employees','EmployeeGuid',asText(f.CurrentEmployeeGuid)) : null,
    normalizedCode ? one('AssetCodes','NormalizedCode',normalizedCode).then((row) => asText(row?.fields.DisplayCode)) : null,
  ]);
  return {id:String(f.AssetGuid),name:String(f.AssetName),serial:asText(f.SerialNumber),code,category:category ?? '—',
    department:department ?? '—',location,employee,lifecycle:String(f.Lifecycle),archived_at:asText(f.ArchivedAt),
    operational_status:has(grants,['admin','technical','viewer'],dept) ? asText(f.OperationalSummary) : null,
    incomplete:asBool(f.Incomplete),maintenance:asBool(f.OpenMaintenance)};
}

const cursorSchema = z.object({ bucket:z.number().int().min(0).max(31), next:z.string().nullable(), binding:z.string(),
  mode:z.enum(['bucket','name','serial']) });
function cursorSecret() {
  const key = Buffer.from(process.env.ITAMS_SESSION_KEY ?? '', 'base64url');
  if (key.length < 32) throw new Error('Missing SharePoint cursor signing key');
  return key;
}

export async function sharePointAssetPage(actor: Actor, filters: Filters): Promise<{ rows: AssetRow[]; nextCursor: string | null }> {
  const {user,grants} = await access(actor);
  const query = filters.q ? normalizeCode(filters.q) : null;
  if (filters.acquiredFrom || filters.acquiredTo) throw new DomainError('Acquisition-date filters are not available in this pilot.',422);
  if (query && query.length < 2) throw new DomainError('Enter at least two characters to search.',422);
  const binding = JSON.stringify([user.id,policyKey(grants),{...filters,cursor:undefined}]);
  let bucket = 0;
  let next: string | null = null;
  let mode: 'bucket'|'name'|'serial' = query ? 'name' : 'bucket';
  if (filters.cursor) {
    try {
      const {payload} = await jwtVerify(filters.cursor,cursorSecret(),{audience:'itams-sharepoint-registry',algorithms:['HS256']});
      const decoded = cursorSchema.parse(payload);
      if (decoded.binding !== binding) throw new Error('The query changed');
      ({bucket,next,mode} = decoded);
    } catch { throw new DomainError('This page link has expired. Run the search again.',400); }
  }
  const code = query && !filters.cursor ? await one('AssetCodes','NormalizedCode',query) : null;
  let exact = code?.fields.AssetGuid ? await one('Assets','AssetGuid',String(code.fields.AssetGuid)) : undefined;
  if (exact?.fields.CanonicalAssetGuid) exact = await one('Assets','AssetGuid',String(exact.fields.CanonicalAssetGuid));
  const configured = sharePointList('Assets');
  const visible = (item: ListItem) => {
    const f = item.fields;
    const dept = String(f.DepartmentGuid);
    return !f.PendingOperationGuid && assetVisible(f,grants) && (filters.archived || !f.ArchivedAt)
      && (!filters.category || f.CategoryGuid === filters.category)
      && (!filters.department || dept === filters.department)
      && (!filters.location || f.CurrentLocationGuid === filters.location)
      && (!filters.lifecycle || f.Lifecycle === filters.lifecycle)
      && (!filters.operational || (has(grants,['admin','technical','viewer'],dept) && f.OperationalSummary === filters.operational))
      && (filters.attention !== 'available' || (f.Lifecycle === 'inventory' && !f.Unavailable))
      && (filters.attention !== 'incomplete' || f.Incomplete === true)
      && (filters.attention !== 'maintenance' || f.OpenMaintenance === true);
  };
  const items: ListItem[] = exact && visible(exact) ? [exact] : [];
  if (exact) return {rows:await Promise.all(items.map((item) => registryRow(item,grants,referenceLabel()))),nextCursor:null};
  if (query) {
    const serial = (!filters.cursor || mode === 'serial') ?
      await configured.graph.page(configured.id,configured.fields,condition('SerialSearch','eq',query),next ?? undefined,25) : null;
    if (serial?.value.length) mode = 'serial';
    const page = mode === 'serial' && serial ? serial :
      await configured.graph.page(configured.id,configured.fields,condition('NameSearch','startswith',query),next ?? undefined,25);
    items.push(...page.value.filter(visible));
    next = page['@odata.nextLink'] ?? null;
    if (!next) bucket = 32;
  } else {
    for (let requests = 0; requests < 5 && bucket < 32 && !items.length; requests++) {
      const suffix = String(bucket).padStart(2,'0');
      const index = filters.department ? 'DepartmentBucket' : 'QueryBucket';
      const key = filters.department ? filters.department + ':' + suffix : suffix;
      const page = await configured.graph.page(configured.id,configured.fields,condition(index,'eq',key),next ?? undefined,25);
      items.push(...page.value.filter(visible));
      next = page['@odata.nextLink'] ?? null;
      if (!next) bucket++;
    }
  }
  const label = referenceLabel();
  const nextCursor = bucket < 32 ? await new SignJWT({bucket,next,binding,mode}).setProtectedHeader({alg:'HS256'})
    .setAudience('itams-sharepoint-registry').setExpirationTime('15m').sign(cursorSecret()) : null;
  return {rows:await Promise.all(items.map((item) => registryRow(item,grants,label))),nextCursor};
}

export async function sharePointAssetDetail(actor: Actor, assetId: string) {
  const {grants} = await access(actor);
  const item = await one('Assets','AssetGuid',assetId);
  if (!item || !assetVisible(item.fields,grants)) return null;
  const f = item.fields;
  if (f.PendingOperationGuid) throw new DomainError('This asset is being updated. Try again shortly.',409);
  const dept = String(f.DepartmentGuid);
  const canFinance = canReadFinancialAsset(grants,dept,Boolean(f.ArchivedAt));
  const canTech = has(grants,['admin','technical'],dept);
  const canSummary = canTech || has(grants,['viewer'],dept);
  const label = referenceLabel();
  const row = await registryRow(item,grants,label);
  const asset: DetailAsset = {id:assetId,name:row.name,version:Number(f.DomainVersion),department_id:dept,
    category_id:String(f.CategoryGuid),lifecycle:row.lifecycle,archived_at:row.archived_at,code:row.code,
    department:row.department,category:row.category,canonical_id:asText(f.CanonicalAssetGuid),
    brand:asText(f.Brand),model:asText(f.Model),serial:asText(f.SerialNumber),description:asText(f.Description),
    created_at:asText(f.Created),updated_at:asText(f.Modified)};
  const [fin,tech,placement,maintenanceRows,bal,physical,codes,coreEvents,financeEvents] = await Promise.all([
    canFinance ? one('AssetFinance','AssetGuid',assetId) : null,
    canSummary ? one('AssetTechnical','AssetGuid',assetId) : null,
    bounded('Assignments',condition('AssetGuid','eq',assetId)),
    canTech ? bounded('Maintenance',condition('AssetGuid','eq',assetId)) : [],
    canFinance ? bounded('FinancialBalances',condition('AssetGuid','eq',assetId)) : [],
    one('PhysicalDisposal','AssetGuid',assetId),
    bounded('AssetCodes',condition('AssetGuid','eq',assetId)),
    bounded('AuditEvents',condition('AssetGuid','eq',assetId)),
    canFinance ? bounded('FinanceAuditEvents',condition('AssetGuid','eq',assetId)) : [],
  ]);
  const ff = fin?.fields;
  const tf = tech?.fields;
  const financial: DomainRecord | undefined = ff ? {version:Number(ff.DomainVersion), purchase_price:fromMinorUnits(ff.PurchasePriceMinor),
    currency:ff.CurrencyCode, acquisition_date:ff.AcquisitionDateIso,supplier_id:ff.SupplierGuid,purchase_order:ff.PurchaseOrder,
    invoice:ff.Invoice,classification:ff.Classification,useful_life_months:ff.UsefulLifeMonths,salvage_value:fromMinorUnits(ff.SalvageValueMinor),
    in_service_date:ff.InServiceDateIso,financial_status:ff.Status} : undefined;
  const technical: DomainRecord | undefined = canTech && tf ? {version:Number(tf.DomainVersion),condition:tf.Condition,
    operational_status:tf.OperationalStatus,specifications:jsonObject(tf.Specifications),warranty_start:tf.WarrantyStartIso,
    warranty_expires:tf.WarrantyExpiresIso,warranty_provider:tf.WarrantyProvider,remarks:tf.Remarks} : undefined;
  const summary = tf ? {condition:String(tf.Condition ?? ''),operational_status:String(tf.OperationalStatus)} : undefined;
  const balances: HistoryRecord[] = [...new Map(bal.sort((a,b) => Number(a.fields.Revision)-Number(b.fields.Revision))
    .map(({fields:r}) => [String(r.AsOfDateIso),{id:String(r.BalanceKey),as_of:String(r.AsOfDateIso),currency:asText(r.CurrencyCode),
      annual_depreciation:fromMinorUnits(r.AnnualDepreciationMinor),accumulated_depreciation:fromMinorUnits(r.AccumulatedDepreciationMinor),
      net_book_value:fromMinorUnits(r.NetBookValueMinor),revision:asNumber(r.Revision)}])).values()]
    .sort((a,b) => b.as_of.localeCompare(a.as_of));
  const assignments: HistoryRecord[] = await Promise.all(placement.filter(({fields:r}) =>
    typeof r.DepartmentGuid === 'string' && has(grants,readRoles,r.DepartmentGuid)).map(async ({fields:r}) => ({
    id:String(r.AssignmentGuid),movement:asText(r.Movement),started_at:asText(r.StartedAt),ended_at:asText(r.EndedAt),
    department:await label('Departments','DepartmentGuid',asText(r.DepartmentGuid)),
    location:await label('Locations','LocationGuid',asText(r.LocationGuid)),
    employee:has(grants,['admin','accounting','technical'],String(r.DepartmentGuid)) ?
      await label('Employees','EmployeeGuid',asText(r.EmployeeGuid)) : null,
  })));
  assignments.sort((a,b) => String(b.started_at).localeCompare(String(a.started_at)));
  const maintenance: HistoryRecord[] = maintenanceRows.map(({fields:r}) => ({id:String(r.MaintenanceGuid),kind:asText(r.Kind),
    opened_on:asText(r.OpenedOnIso),closed_on:asText(r.ClosedOnIso),description:asText(r.Description),outcome:asText(r.Outcome)}));
  const audit: AuditRecord[] = [...coreEvents,...financeEvents].flatMap(({fields:r}) => {
    const eventDept = asText(r.DepartmentGuid);
    if (r.Domain === 'technical' && (!canTech || !eventDept || !has(grants,['admin','technical'],eventDept))) return [];
    if (r.Domain === 'shared' && (!eventDept || !has(grants,readRoles,eventDept))) return [];
    if (r.Domain === 'finance' && !canFinance) return [];
    if (!['technical','shared','finance'].includes(String(r.Domain))) return [];
    const roles: unknown = typeof r.ActorRoles === 'string' ? JSON.parse(r.ActorRoles) : [];
    return [{id:String(r.EventGuid),action:String(r.Action),domain:String(r.Domain),occurred_at:String(r.OccurredAt),
      actor_roles:z.array(z.string()).catch([]).parse(roles),actor_name:null,actor_id:asText(r.ActorGuid),
      request_id:asText(r.RequestId),target_id:asText(r.TargetGuid),
      previous:r.BeforeValues ? JSON.parse(String(r.BeforeValues)) : null, updated:r.AfterValues ? JSON.parse(String(r.AfterValues)) : null}];
  });
  audit.sort((a,b) => b.occurred_at.localeCompare(a.occurred_at));
  const checked = await one('Assets','AssetGuid',assetId);
  const originalTag = item.eTag ?? item['@odata.etag'];
  if (!originalTag || !checked || checked.fields.PendingOperationGuid || (checked.eTag ?? checked['@odata.etag']) !== originalTag) {
    throw new DomainError('This asset changed. Reload and try again.',409);
  }
  return {asset,financial,technical,summary,balances,assignments,maintenance,audit:audit.slice(0,100),
    aliases:codes.filter((code) => code.fields.NormalizedCode !== f.CurrentCodeNorm)
      .map((code) => ({display_code:String(code.fields.DisplayCode)})),
    disposal:physical ? {id:assetId,physical_on:asText(physical.fields.PhysicalDateIso),method:asText(physical.fields.Method),
      evidence_reference:asText(physical.fields.EvidenceReference)} : undefined,
    financialDisposal:ff?.DisposalPostingDateIso ? {date:ff.DisposalPostingDateIso,reference:ff.DisposalPostingReference,
      proceeds:fromMinorUnits(ff.DisposalProceedsMinor),currency:ff.DisposalCurrencyCode} : undefined};
}
