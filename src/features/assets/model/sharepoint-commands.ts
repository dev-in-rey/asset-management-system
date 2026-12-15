import 'server-only';
import { randomUUID } from 'node:crypto';
import { DomainError } from '@/shared/server/errors';
import { normalizeCode, toMinorUnits } from '@/shared/server/sharepoint/codec';
import { bounded, one } from '@/shared/server/sharepoint/list-queries';
import { condition, type Fields, type ListItem } from '@/shared/server/sharepoint/graph';
import { audit, digest, ensure, patch, requireWrites, stableGuid } from '@/shared/server/sharepoint/writes';
import type { AssetCommand } from './validation';

type Command = Exclude<AssetCommand,'register'> | 'duplicate';
type Step = { list: string; key: string; value: string; fields: Fields; create?: boolean };
type Plan = { version: number; at: string; changes: Fields; steps: Step[]; detail: Fields; before?: Fields; survivor?: {id:string;etag:string; version:number; department:string} };
const tag = (item: ListItem) => item.eTag ?? item['@odata.etag'];
const financeCommands = ['finance','balance','post_disposal'];
const adminCommands = ['identity','archive','duplicate'];

function check(condition: unknown, message: string, status = 422): asserts condition {
  if (!condition) throw new DomainError(message,status);
}

async function active(list: string, column: string, value: unknown) {
  check(typeof value === 'string' && (await one(list,column,value))?.fields.Active === true,'Select an active reference.');
}

async function createPlan(command: Command, item: ListItem, p: Fields, actor: string, roles: string[], op: string): Promise<Plan> {
  const asset = item.fields;
  const id = String(asset.AssetGuid);
  const version = Number(asset.DomainVersion);
  const at = new Date().toISOString();
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at));
  const plan: Plan = { version, at, changes:{DomainVersion:version+1}, steps:[], detail:{} };
  if (!financeCommands.includes(command)) {
    plan.before = {name:asset.AssetName,code:asset.CurrentCodeNorm,category:asset.CategoryGuid,department:asset.DepartmentGuid,
      location:asset.CurrentLocationGuid,employee:asset.CurrentEmployeeGuid,lifecycle:asset.Lifecycle,version};
  }
  const step = (list: string, key: string, value: string, fields: Fields, create = false) =>
    plan.steps.push({list,key,value,fields,create});
  const select = (list: string) => bounded(list,condition('AssetGuid','eq',id));
  const closeAssignment = async () => {
    const assignments = (await select('Assignments')).filter(({fields}) => !fields.EndedAt);
    check(assignments.length <= 1,'Assignment history requires reconciliation.',409);
    const current = assignments[0]?.fields;
    if (current) {
      plan.at = new Date(Math.max(Date.parse(at),Date.parse(String(current.StartedAt))+1)).toISOString();
      step('Assignments','AssignmentGuid',String(current.AssignmentGuid),{EndedAt:plan.at,ClosingOperationGuid:op});
    }
    Object.assign(plan.changes,{CurrentAssignmentGuid:null,CurrentEmployeeGuid:null,CurrentLocationGuid:null});
  };
  const financial = async () => (await one('AssetFinance','AssetGuid',id))?.fields;
  const amount = (key: string) => toMinorUnits(p[key] as string | undefined);
  if (p.version !== undefined && !['finance','technical'].includes(command)) {
    check(p.version === version,'This record changed. Reload and try again.',409);
  }
  switch (command) {
    case 'identity': {
      await active('EquipmentCategories','CategoryGuid',p.category_id);
      const code = normalizeCode(String(p.code));
      const reservation = await one('AssetCodes','NormalizedCode',code);
      check(!reservation || reservation.fields.AssetGuid === id,'This asset code is already reserved.',409);
      step('AssetCodes','NormalizedCode',code,{Title:p.code,AssetGuid:id,DisplayCode:p.code,
        IssuedAt:reservation?.fields.IssuedAt ?? at,ReplacedAt:null,ReservationStatus:'published',OperationGuid:op},true);
      if (asset.CurrentCodeNorm && asset.CurrentCodeNorm !== code) {
        step('AssetCodes','NormalizedCode',String(asset.CurrentCodeNorm),{ReplacedAt:at});
      }
      Object.assign(plan.changes,{Title:p.name,AssetName:p.name,NameSearch:normalizeCode(String(p.name)),
        CategoryGuid:p.category_id,Brand:p.brand ?? null,Model:p.model ?? null,SerialNumber:p.serial ?? null,
        SerialSearch:p.serial ? normalizeCode(String(p.serial)) : null,Description:p.description ?? null,CurrentCodeNorm:code});
      break;
    }
    case 'finance': {
      const prior = await financial();
      plan.before = prior;
      check(Number(prior?.DomainVersion ?? 0) === p.version,'This record changed. Reload and try again.',409);
      check(!prior || ['pending','recorded'].includes(String(prior.Status)),'Financial record is closed.');
            const purchase = amount('purchase_price');
      const salvage = amount('salvage_value');
      check((purchase===null && salvage===null) || p.currency,'Choose a currency for the purchase price or salvage value.');
      check(purchase===null || salvage===null || BigInt(salvage)<=BigInt(purchase),'Salvage value cannot exceed the purchase price.');
      check((await select('FinancialBalances')).every(({fields})=>fields.CurrencyCode === p.currency),'Currency conflicts with approved balances.');
      if (p.supplier_id) await active('Suppliers','SupplierGuid',p.supplier_id);
      step('AssetFinance','AssetGuid',id,{PurchasePriceMinor:purchase,CurrencyCode:p.currency ?? null,
        AcquisitionDateIso:p.acquisition_date ?? null,SupplierGuid:p.supplier_id ?? null,PurchaseOrder:p.purchase_order ?? null,
        Invoice:p.invoice ?? null,Classification:p.classification ?? null,UsefulLifeMonths:p.useful_life_months ?? null,
        SalvageValueMinor:salvage,InServiceDateIso:p.in_service_date ?? null,
        Status:p.purchase_price != null && p.acquisition_date ? 'recorded' : 'pending',DomainVersion:Number(p.version)+1},true);
      break;
    }
    case 'balance': {
      check(['annual_depreciation','accumulated_depreciation','net_book_value'].some((field)=>p[field]!=null),
        'Enter at least one opening balance amount.');
      const prior = await financial();
      check(prior?.CurrencyCode === p.currency && !['disposed','not_applicable'].includes(String(prior?.Status)),
        'Balance currency must match an open financial record.');
      const revision = Math.max(0,...(await select('FinancialBalances')).filter(({fields})=>fields.AsOfDateIso === p.as_of)
        .map(({fields})=>Number(fields.Revision)))+1;
      step('FinancialBalances','BalanceKey',`${id}:${p.as_of}:${revision}`,{AssetGuid:id,AsOfDateIso:p.as_of,
        Revision:revision,CurrencyCode:p.currency,AnnualDepreciationMinor:amount('annual_depreciation'),
        AccumulatedDepreciationMinor:amount('accumulated_depreciation'),NetBookValueMinor:amount('net_book_value'),
        ApprovedAt:at,ApprovedByGuid:actor,OperationGuid:op},true);
      break;
    }
    case 'technical': {
      const prior = (await one('AssetTechnical','AssetGuid',id))?.fields;
      plan.before = prior;
      check(Number(prior?.DomainVersion ?? 0) === p.version,'This record changed. Reload and try again.',409);
      const category = await one('EquipmentCategories','CategoryGuid',String(asset.CategoryGuid));
      const permitted = JSON.parse(String(category?.fields.SpecificationSchema || '{}')) as Fields;
      check(!Object.keys(permitted).length || Object.keys(p.specifications ?? {}).every((key)=>Object.hasOwn(permitted,key)),
        'Specifications must match the category.');
      check(!p.warranty_start || !p.warranty_expires || String(p.warranty_expires)>=String(p.warranty_start),
        'Warranty expiry cannot be before its start date.');
      const state = p.operational_status ?? 'unknown';
      step('AssetTechnical','AssetGuid',id,{Condition:p.condition ?? null,OperationalStatus:state,
        Specifications:JSON.stringify(p.specifications ?? {}),WarrantyStartIso:p.warranty_start ?? null,
        WarrantyExpiresIso:p.warranty_expires ?? null,WarrantyProvider:p.warranty_provider ?? null,
        Remarks:p.remarks ?? null,DomainVersion:Number(p.version)+1},true);
      Object.assign(plan.changes,{OperationalSummary:state,ConditionSummary:p.condition ?? null});
      break;
    }
    case 'move': {
      const lifecycle = String(asset.Lifecycle);
      const employee = p.employee_id ?? null;
      const move = String(p.movement);
      const valid = {stock:['registered','inventory'].includes(lifecycle) && !employee,return:lifecycle==='deployed' && !employee,
        deploy:lifecycle==='inventory',assign:['inventory','deployed'].includes(lifecycle) && !!employee,transfer:lifecycle==='deployed'};
      check(valid[move as keyof typeof valid] && !asset.Unavailable,'Movement is unavailable for this lifecycle or open maintenance.');
      await active('Departments','DepartmentGuid',p.department_id);
      await active('Locations','LocationGuid',p.location_id);
      if (employee) {
        const person = await one('Employees','EmployeeGuid',String(employee));
        check(person?.fields.Active && person.fields.DepartmentGuid===p.department_id,'Select an active employee in the destination department.');
      }
      await closeAssignment();
      step('Assignments','AssignmentGuid',op,{AssetGuid:id,DepartmentGuid:p.department_id,EmployeeGuid:employee,LocationGuid:p.location_id,
        StartedAt:plan.at,Movement:move,Reason:p.reason ?? null,ActorGuid:actor,OpeningOperationGuid:op,HistoryBucket:id+':'+at.slice(0,7)},true);
      Object.assign(plan.changes,{DepartmentGuid:p.department_id,DepartmentBucket:String(p.department_id)+':'+String(asset.QueryBucket),
        CurrentAssignmentGuid:op,CurrentEmployeeGuid:employee,CurrentLocationGuid:p.location_id,
        Lifecycle:['stock','return'].includes(move) ? 'inventory' : 'deployed'});
      break;
    }
    case 'maintenance_open':
      check(!['disposed','retired'].includes(String(asset.Lifecycle)),'Asset is retired or disposed.');
      step('Maintenance','MaintenanceGuid',op,{AssetGuid:id,HistoryBucket:id+':'+at.slice(0,7),Kind:p.kind,
        OpenedOnIso:p.date,Description:p.description,Unavailable:p.unavailable ?? false,OpenedByGuid:actor},true);
      Object.assign(plan.changes,{OpenMaintenance:true,Unavailable:Boolean(asset.Unavailable || p.unavailable)});
      break;
    case 'maintenance_close': {
      const open = (await select('Maintenance')).filter(({fields})=>!fields.ClosedOnIso);
      const record = open.find(({fields})=>fields.MaintenanceGuid===p.record_id);
      check(record && String(p.date)>=String(record.fields.OpenedOnIso),'Select an open maintenance record and a valid closing date.');
      step('Maintenance','MaintenanceGuid',String(p.record_id),{ClosedOnIso:p.date,Outcome:p.outcome,ClosedByGuid:actor});
      Object.assign(plan.changes,{OpenMaintenance:open.length>1,Unavailable:open.some(({fields})=>fields.MaintenanceGuid!==p.record_id && fields.Unavailable)});
      break;
    }
    case 'retire':
      check(!['disposed','retired'].includes(String(asset.Lifecycle)) && !asset.OpenMaintenance,'Close maintenance before retiring an active asset.');
      await closeAssignment();
      plan.changes.Lifecycle = 'retired';
      break;
    case 'dispose':
      check(asset.Lifecycle === 'retired' && String(p.date)<=today,'Retire the asset and enter a disposal date on or before today.');
      step('PhysicalDisposal','AssetGuid',id,{PhysicalDateIso:p.date,Method:p.method,EvidenceReference:p.reference ?? null,PhysicalActorGuid:actor},true);
      plan.changes.Lifecycle = 'disposed';
      break;
    case 'post_disposal': {
      const prior = await financial();
      plan.before = prior;
      const physical = (await one('PhysicalDisposal','AssetGuid',id))?.fields;
      check(asset.Lifecycle === 'disposed' && physical && !prior?.DisposalActorGuid,'Record physical disposal first. Financial disposal may already be closed.');
      check(String(p.date)<=today && String(p.date)>=String(physical.PhysicalDateIso) && (p.not_applicable || p.reference),
        'Enter a valid posting date and posting reference.');
      check(!p.not_applicable || (prior?.PurchasePriceMinor==null && !prior?.AcquisitionDateIso),'Recorded acquisition details require financial disposal posting.');
      check(!p.proceeds || (p.currency && (!prior?.CurrencyCode || prior.CurrencyCode===p.currency)),'Disposal currency must match acquisition currency.');
      step('AssetFinance','AssetGuid',id,{Status:p.not_applicable?'not_applicable':'disposed',DisposalPostingDateIso:p.date,
        DisposalPostingReference:p.reference ?? null,DisposalProceedsMinor:amount('proceeds'),DisposalCurrencyCode:p.currency ?? null,
        DisposalActorGuid:actor,DomainVersion:Number(prior?.DomainVersion ?? 0)+1},true);
      break;
    }
    case 'archive':
    case 'duplicate': {
      check(!asset.OpenMaintenance && !asset.CurrentEmployeeGuid,'Close maintenance and return assigned equipment first.');
      const rows = await Promise.all([select('TechnicalImportRows'),select('FinanceImportRows')]);
      const unresolved = rows.flat().filter(({fields})=>['pending','failed'].includes(String(fields.State)));
      const batches = new Map<string, Promise<ListItem|undefined>>();
      for (const {fields} of unresolved) {
        const batchId = String(fields.BatchGuid ?? '');
        check(batchId,'An unresolved import record requires reconciliation.',409);
        const batch = batches.get(batchId) ?? one('ImportBatches','BatchGuid',batchId);
        batches.set(batchId,batch);
        check((await batch)?.fields.PreviewKey !== fields.BatchRevisionKey,'Resolve pending import records first.');
      }
      if (command === 'archive') {
        check(asset.Lifecycle==='disposed' && ['disposed','not_applicable'].includes(String((await financial())?.Status)),
          'Complete physical and financial disposal before archival.');
      } else {
        const survivor = await one('Assets','AssetGuid',String(p.survivor));
        check(survivor && survivor.fields.AssetGuid!==id && !survivor.fields.ArchivedAt && !survivor.fields.PendingOperationGuid,
          'Choose a different active asset as the survivor.');
        check(['registered','inventory'].includes(String(asset.Lifecycle)),'Only registered or inventory assets can be confirmed as duplicates.');
        for (const [list,role] of [['AssetFinance','accounting'],['AssetTechnical','technical']]) {
          if (await one(list,'AssetGuid',id)) {
            check(roles.includes(role) && await one(list,'AssetGuid',String(p.survivor)),
              'Verify domain records on the survivor with the appropriate role.');
          }
        }
        await closeAssignment();
        const survivorTag = tag(survivor);
        check(survivorTag,'The survivor record needs a current ETag.',409);
        plan.survivor = {id:String(p.survivor),etag:survivorTag,version:Number(survivor.fields.DomainVersion),
          department:String(survivor.fields.DepartmentGuid)};
        for (const code of await select('AssetCodes')) {
          check(code.fields.ReservationStatus==='published','Resolve unpublished asset codes before merging.',409);
          step('AssetCodes','NormalizedCode',String(code.fields.NormalizedCode),{AssetGuid:p.survivor,ReplacedAt:code.fields.ReplacedAt ?? at});
        }
        plan.changes.CanonicalAssetGuid = p.survivor;
      }
      Object.assign(plan.changes,{ArchivedAt:at,ArchivedByGuid:actor,ArchiveReason:p.reason});
      break;
    }
  }
  if (command==='finance' || command==='technical' || command==='identity') {
    const [hasFinance,hasTechnical] = await Promise.all([
      command==='finance' ? true : one('AssetFinance','AssetGuid',id),
      command==='technical' ? true : one('AssetTechnical','AssetGuid',id),
    ]);
    plan.changes.Incomplete = !(plan.changes.CurrentCodeNorm ?? asset.CurrentCodeNorm) || !hasFinance || !hasTechnical;
  }
  plan.detail = p;
  return plan;
}

async function applyStep(step: Step, operation: string, assetId: string) {
  const fields = {...step.fields,LastOperationGuid:operation};
  let item = await one(step.list,step.key,step.value);
  if (!item && step.create) item = await ensure(step.list,step.key,step.value,{Title:step.value,...fields});
  check(item,'A related SharePoint record is missing.',409);
  if (step.list==='AssetCodes') check(item.fields.AssetGuid===assetId || item.fields.LastOperationGuid===operation,
    'This asset code is already reserved.',409);
  if (item.fields.LastOperationGuid!==operation) await patch(step.list,item,fields);
}

export async function changeAsset(actor: string, roles: string[], command: Command, p: Fields & { id: string }, key: string) {
  const isFinance = financeCommands.includes(command);
  const isAdmin = adminCommands.includes(command);
  check(roles.includes(isFinance?'accounting':isAdmin?'admin':'technical'),'You do not have permission for this command.',403);
  await requireWrites();
  const address = `command:${actor}:${key}`;
  const op = stableGuid(address);
  const payload = digest([command,p]);
  const plans = isFinance ? 'FinanceCommandPlans' : 'CoreCommandPlans';
  let receipt = await one('Operations','OperationKey',address);
  let asset = await one('Assets','AssetGuid',p.id);
  check(asset,'Asset is unavailable.',404);
  if (!receipt) {
    check(!asset.fields.PendingOperationGuid && !asset.fields.ArchivedAt,'Asset is archived or another operation is in progress.',409);
    const plan = await createPlan(command,asset,p,actor,roles,op);
    const saved = await ensure(plans,'OperationGuid',op,{Title:op,Plan:JSON.stringify({payload,tag:tag(asset),plan})});
    check((JSON.parse(String(saved.fields.Plan)) as {payload:string}).payload===payload,'This key is bound to another request.',409);
    receipt = await ensure('Operations','OperationKey',address,{Title:address,OperationGuid:op,Kind:'command',
      State:'prepared',AssetGuid:p.id,ActorGuid:actor,PayloadDigest:payload,PayloadDocumentId:op});
  }
  check(receipt.fields.PayloadDigest===payload,'This key is bound to another request.',409);
  if (receipt.fields.State==='complete') return { id:p.id };
  const saved = await one(plans,'OperationGuid',op);
  check(saved,'The operation plan requires administrator reconciliation.',409);
  const stored = JSON.parse(String(saved.fields.Plan)) as {tag:string;plan:Plan};
  const plan = stored.plan;
  if (receipt.fields.LeaseOwner && Date.parse(String(receipt.fields.LeaseUntil))>Date.now()) {
    throw new DomainError('This operation is already running. Retry shortly.',409);
  }
  const lease = randomUUID();
  await patch('Operations',receipt,{LeaseOwner:lease,LeaseUntil:new Date(Date.now()+300_000).toISOString()});
  const currentReceipt = async () => {
    const current = await one('Operations','OperationKey',address);
    check(current?.fields.LeaseOwner===lease && Date.parse(String(current.fields.LeaseUntil))>Date.now(),
      'The operation lease expired. Retry the original request.',409);
    return current;
  };
  try {
    receipt = await currentReceipt();
    asset = await one('Assets','AssetGuid',p.id);
    check(asset,'Asset is unavailable.',404);
    if (receipt.fields.State !== 'committed') {
      const survivor = plan.survivor ? await one('Assets','AssetGuid',plan.survivor.id) : null;
      if (plan.survivor) {
        check(survivor && (survivor.fields.PendingOperationGuid===op || (!survivor.fields.PendingOperationGuid &&
          tag(survivor)===plan.survivor.etag)),'The selected survivor changed. Reload and try again.',409);
        if (survivor.fields.PendingOperationGuid!==op) await patch('Assets',survivor,{PendingOperationGuid:op});
      }
      try {
        if (asset.fields.PendingOperationGuid!==op) {
          check(!asset.fields.PendingOperationGuid && tag(asset)===stored.tag && Number(asset.fields.DomainVersion)===plan.version,
            'This record changed. Reload and try again.',409);
          await patch('Assets',asset,{PendingOperationGuid:op});
        }
      } catch (error) {
        const source = await one('Assets','AssetGuid',p.id);
        if (plan.survivor && source?.fields.PendingOperationGuid!==op) {
          const target = await one('Assets','AssetGuid',plan.survivor.id);
          if (target?.fields.PendingOperationGuid===op) await patch('Assets',target,{PendingOperationGuid:null});
        }
        throw error;
      }
      for (const step of plan.steps) {
        await currentReceipt();
        await applyStep(step,op,p.id);
      }
      await audit({key:op+':0',actor,roles,action:'asset.'+command,domain:isFinance?'finance':isAdmin?'shared':'technical',
        asset:p.id,target:p.id,department:String(plan.changes.DepartmentGuid ?? asset.fields.DepartmentGuid),before:plan.before,after:plan.detail,at:plan.at,operation:op});
      if (plan.survivor) await audit({key:op+':1',actor,roles,action:'asset.duplicate_linked',domain:'shared',
        asset:plan.survivor.id,target:p.id,department:plan.survivor.department,after:{duplicate_id:p.id},at:plan.at,operation:op});
      await patch('Operations',await currentReceipt(),{State:'committed'});
    }
    if (plan.survivor) {
      const target = await one('Assets','AssetGuid',plan.survivor.id);
      if (target?.fields.PendingOperationGuid===op) await patch('Assets',target,{PendingOperationGuid:null,LastOperationGuid:op,
        DomainVersion:plan.survivor.version+1});
    }
    asset = await one('Assets','AssetGuid',p.id);
    if (asset?.fields.PendingOperationGuid===op) {
      await patch('Assets',asset,{...plan.changes,PendingOperationGuid:null,LastOperationGuid:op});
    }
    await patch('Operations',await currentReceipt(),{State:'complete',LeaseOwner:null,LeaseUntil:null,CompletedAt:new Date().toISOString()});
    return {id:p.id};
  } catch (error) {
    await currentReceipt().then((current)=>patch('Operations',current,{LeaseOwner:null,LeaseUntil:null})).catch(()=>undefined);
    throw error;
  }
}
