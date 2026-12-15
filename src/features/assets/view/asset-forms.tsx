import { randomUUID } from 'node:crypto';
import { assetAction } from '@/features/assets/controller/actions';
import { conditions, operationalStates } from '@/features/assets/model/validation';
import type { DetailAsset, DomainRecord, HistoryRecord, Option } from '@/features/assets/model/types';
import { Check, Field, Select, TextArea, pick } from '@/shared/ui/fields';
import { SubmitForm } from '@/shared/ui/form';
import { day } from '@/shared/ui/format';

type References = { departments: Option[]; categories: Option[]; employees: Option[]; locations: Option[]; suppliers: Option[] };

function display(value: unknown) {
  return value == null ? '' : value instanceof Date ? day(value) : String(value);
}

export function AssetIdentityForm({ reference, asset }: { reference: References; asset?: DetailAsset }) {
  return <SubmitForm action={assetAction.bind(null,asset ? 'identity' : 'register')}
    label={asset ? 'Save identity' : 'Register asset'}>
    <input type="hidden" name="_key" value={randomUUID()}/>
    {asset && <><input type="hidden" name="id" value={asset.id}/><input type="hidden" name="version" value={asset.version}/></>}
    <div className="form-grid">
      <Field label="Equipment name" name="name" defaultValue={asset?.name} required maxLength={250}/>
      <Field label="Asset code" name="code" defaultValue={asset?.code ?? ''} required maxLength={250}/>
      <Select label="Category" name="category_id" values={pick(reference.categories,asset?.category_id)} defaultValue={asset?.category_id} required/>
      {!asset && <Select label="Custodian department" name="department_id" values={pick(reference.departments)} required/>}
      <Field label="Brand" name="brand" defaultValue={display(asset?.brand)} maxLength={250}/>
      <Field label="Model" name="model" defaultValue={display(asset?.model)} maxLength={250}/>
      <Field label="Serial number" name="serial" defaultValue={display(asset?.serial)} maxLength={250}/>
      <TextArea label="Description" name="description" defaultValue={display(asset?.description)} maxLength={4000}/>
    </div>
  </SubmitForm>;
}

export function FinanceForm({ assetId, financial, suppliers }: { assetId: string; financial?: DomainRecord; suppliers: Option[] }) {
  return <SubmitForm action={assetAction.bind(null,'finance')} label="Save financial information">
    <input type="hidden" name="_key" value={randomUUID()}/>
    <input type="hidden" name="id" value={assetId}/><input type="hidden" name="version" value={financial?.version ?? 0}/>
    <div className="form-grid">
      <Field label="Purchase price" name="purchase_price" inputMode="decimal" defaultValue={display(financial?.purchase_price)}/>
      <Field label="Currency code" name="currency" maxLength={3} pattern="[A-Z]{3}" placeholder="PHP" defaultValue={display(financial?.currency)}/>
      <Field label="Acquisition date" name="acquisition_date" type="date" defaultValue={display(financial?.acquisition_date)}/>
      <Select label="Supplier" name="supplier_id" values={pick(suppliers,display(financial?.supplier_id))} defaultValue={display(financial?.supplier_id)}/>
      <Field label="Purchase order number" name="purchase_order" defaultValue={display(financial?.purchase_order)}/>
      <Field label="Invoice number" name="invoice" defaultValue={display(financial?.invoice)}/>
      <Field label="Financial classification" name="classification" defaultValue={display(financial?.classification)}/>
      <Field label="Useful life (months)" name="useful_life_months" type="number" min="1" max="1200" defaultValue={display(financial?.useful_life_months)}/>
      <Field label="Salvage value" name="salvage_value" inputMode="decimal" defaultValue={display(financial?.salvage_value)}/>
      <Field label="In service date" name="in_service_date" type="date" defaultValue={display(financial?.in_service_date)}/>
    </div>
  </SubmitForm>;
}

export function BalanceForm({ assetId, currency }: { assetId: string; currency: string }) {
  return <SubmitForm action={assetAction.bind(null,'balance')} label="Approve opening balance">
    <input type="hidden" name="id" value={assetId}/><input type="hidden" name="_key" value={randomUUID()}/>
    <div className="form-grid">
      <Field label="As of date" name="as_of" type="date" required/>
      <Field label="Currency code" name="currency" defaultValue={currency} required pattern="[A-Z]{3}" maxLength={3}/>
      <Field label="Annual depreciation" name="annual_depreciation" inputMode="decimal"/>
      <Field label="Accumulated depreciation" name="accumulated_depreciation" inputMode="decimal"/>
      <Field label="Net book value" name="net_book_value" inputMode="decimal"/>
    </div>
  </SubmitForm>;
}

export function TechnicalForm({ assetId, technical, specificationKeys }: {
  assetId: string; technical?: DomainRecord; specificationKeys: string[];
}) {
  return <SubmitForm action={assetAction.bind(null,'technical')} label="Save technical information">
    <input type="hidden" name="_key" value={randomUUID()}/>
    <input type="hidden" name="id" value={assetId}/><input type="hidden" name="version" value={technical?.version ?? 0}/>
    <div className="form-grid">
      <Select label="Condition" name="condition" values={conditions} defaultValue={display(technical?.condition)}/>
      <Select label="Operational status" name="operational_status" values={operationalStates} blank={false} defaultValue={display(technical?.operational_status) || 'unknown'}/>
      <Field label="Warranty start" name="warranty_start" type="date" defaultValue={display(technical?.warranty_start)}/>
      <Field label="Warranty expiry" name="warranty_expires" type="date" defaultValue={display(technical?.warranty_expires)}/>
      <Field label="Warranty provider" name="warranty_provider" defaultValue={display(technical?.warranty_provider)}/>
      <TextArea label={specificationKeys.length ? `Specifications (${specificationKeys.join(', ')})` : 'Specifications (JSON)'}
        name="specifications" placeholder='{"Memory":"16 GB"}' defaultValue={JSON.stringify(technical?.specifications ?? {},null,2)}/>
      <TextArea label="Technical remarks" name="remarks" defaultValue={display(technical?.remarks)} maxLength={4000}/>
    </div>
  </SubmitForm>;
}

export function MovementForm({ asset, reference }: { asset: DetailAsset; reference: References }) {
  const movements = asset.lifecycle === 'registered' ? ['stock'] : asset.lifecycle === 'inventory' ? ['deploy','assign','stock'] : ['assign','transfer','return'];
  return <SubmitForm action={assetAction.bind(null,'move')} label="Record movement" confirm="Record this movement and close the previous placement?">
    <input type="hidden" name="id" value={asset.id}/><input type="hidden" name="version" value={asset.version}/>
    <input type="hidden" name="_key" value={randomUUID()}/>
    <div className="form-grid"><Select label="Movement" name="movement" values={movements} blank={false}/>
      <Select label="Destination department" name="department_id" values={pick(reference.departments,asset.department_id)} defaultValue={asset.department_id} required/>
      <Select label="Destination location" name="location_id" values={pick(reference.locations)} required/>
      <Select label="Employee" name="employee_id" values={pick(reference.employees)} blank="No employee"/>
      <TextArea label="Movement reason" name="reason" maxLength={4000}/></div>
  </SubmitForm>;
}

export function MaintenanceForm({ assetId, record }: { assetId: string; record?: HistoryRecord }) {
  return <SubmitForm action={assetAction.bind(null,record ? 'maintenance_close' : 'maintenance_open')}
    label={record ? 'Close maintenance record' : 'Open maintenance record'}>
    <input type="hidden" name="id" value={assetId}/>
    <input type="hidden" name="_key" value={randomUUID()}/>
    {record && <input type="hidden" name="record_id" value={record.id}/>}
    <div className="form-grid">
      {!record && <Select label="Work type" name="kind" values={['maintenance','repair']} blank={false}/>}
      <Field label={record ? 'Closed on' : 'Opened on'} name="date" type="date" required min={record ? day(record.opened_on) : undefined}/>
      {!record && <Check label="Block equipment movements during work" name="unavailable"/>}
      <TextArea label={record ? 'Outcome' : 'Work description'} name={record ? 'outcome' : 'description'} required maxLength={4000}/>
    </div>
  </SubmitForm>;
}

export function LifecycleForm({ asset, action }: { asset: DetailAsset; action: 'retire' | 'dispose' | 'post_disposal' | 'archive' }) {
  const label = { retire: 'Retire asset', dispose: 'Record physical disposal', post_disposal: 'Post financial disposal', archive: 'Archive asset' }[action];
  return <SubmitForm action={assetAction.bind(null,action)} label={label} confirm={`${label} for ${asset.name}?`} danger={action !== 'post_disposal'}>
    <input type="hidden" name="id" value={asset.id}/><input type="hidden" name="_key" value={randomUUID()}/>
    {action !== 'post_disposal' && <input type="hidden" name="version" value={asset.version}/>}
    <div className="form-grid">
      {(action === 'retire' || action === 'archive') && <TextArea label="Reason" name="reason" required maxLength={4000}/>}
      {(action === 'dispose' || action === 'post_disposal') && <>
        <Field label={action === 'dispose' ? 'Physical disposal date' : 'Financial posting date'} name="date" type="date" required/>
        {action === 'dispose' && <Field label="Disposal method" name="method" required/>}
        <Field label={action === 'dispose' ? 'Evidence reference' : 'Posting reference'} name="reference"/>
      </>}
      {action === 'post_disposal' && <>
        <Field label="Disposal proceeds" name="proceeds" inputMode="decimal"/>
        <Field label="Currency code" name="currency" maxLength={3} pattern="[A-Z]{3}"/>
        <Check label="Financial closure is not applicable" name="not_applicable"/>
      </>}
    </div>
  </SubmitForm>;
}
