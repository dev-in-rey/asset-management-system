import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireActor } from '@/modules/auth';
import { assetDetail, hasGrant, identity, referenceData } from '@/modules/assets';
import { AssetIdentityForm, BalanceForm, FinanceForm, LifecycleForm, MaintenanceForm, MovementForm, TechnicalForm } from '@/components/asset-forms';
import { DataGrid, Field, labelize, PageHead, Status, TextArea } from '@/components/fields';
import { SubmitForm } from '@/components/form';
import { assetAction } from '@/app/workspace-actions';
import { day } from '@/components/report-tables';
import { AuditTable } from '@/components/audit-table';

function show(value: unknown) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'object') return value instanceof Date ? day(value) : JSON.stringify(value);
  return String(value);
}

function Values({ entries }: { entries: [string,unknown][] }) {
  return <DataGrid entries={entries.map(([label,value]) => [label,show(value)])}/>;
}

export default async function AssetPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id },query,actor] = await Promise.all([params,searchParams,requireActor()]);
  if (!z.uuid().safeParse(id).success) notFound();
  const [detail,{ grants },reference] = await Promise.all([assetDetail(actor,id),identity(actor),referenceData(actor)]);
  if (!detail) notFound();
  const { asset,financial,technical,summary,assignments,balances,maintenance,audit,aliases,disposal,financialDisposal } = detail;
  const admin = hasGrant(grants,'admin',asset.department_id);
  const accounting = hasGrant(grants,'accounting',asset.department_id);
  const tech = hasGrant(grants,'technical',asset.department_id);
  const financeRead = accounting || hasGrant(grants,'financial_read',asset.department_id);
  const techRead = tech || admin || hasGrant(grants,'viewer',asset.department_id);
  const editable = !asset.archived_at && !actor.tenant;
  const financialClosed = financial?.financial_status === 'disposed' || financial?.financial_status === 'not_applicable';
  const assigned = ['registered','inventory','deployed'].includes(asset.lifecycle);
  const tabs = [['overview','Overview'], ...(financeRead ? [['financial','Financial']] : []), ...(techRead ? [['technical','Technical']] : []),
    ['assignments','Assignment history'], ...(admin || tech ? [['maintenance','Maintenance']] : []), ['activity','Activity']];
  const tab = tabs.some(([key]) => key === query.tab) ? query.tab : 'overview';
  return <>
    <PageHead title={asset.name} description={`${asset.code ?? 'Legacy asset code pending'} · ${asset.category} · ${asset.department}`}>
      <Status value={asset.archived_at ? 'archived' : asset.lifecycle}/>
      {!actor.tenant && <Link className="btn" href={`/reports?type=history&id=${id}`}>Asset history report</Link>}
      <Link className="btn" href="/assets">Back to registry</Link>
    </PageHead>
    <nav className="tabs no-print" aria-label="Asset sections">{tabs.map(([key,label]) =>
      <Link key={key} href={`/assets/${id}?tab=${key}`} aria-current={tab === key ? 'page' : undefined}>{label}</Link>)}</nav>
    {tab === 'overview' && <>
      <section className="card pad"><h2 className="mb-3">Equipment identity</h2><Values entries={[
        ['Internal ID',asset.id],['Asset code',asset.code],['Previous codes',aliases.map((alias) => alias.display_code).join(', ')],
        ['Brand',asset.brand],['Model',asset.model],['Serial number',asset.serial],['Description',asset.description],
        ['Created',day(asset.created_at)],['Updated',day(asset.updated_at)],['Archived',asset.archived_at],
      ]}/>{asset.canonical_id && <p className="mt-3"><Link href={`/assets/${asset.canonical_id}`}>Open canonical asset</Link></p>}</section>
      {disposal && <section className="card pad section"><h2 className="mb-3">Physical disposal</h2><Values entries={[
        ['Date',day(disposal.physical_on)],['Method',disposal.method],['Evidence',disposal.evidence_reference],
      ]}/></section>}
      {editable && admin && <details className="card pad section"><summary>Edit asset identity</summary><div className="mt-3"><AssetIdentityForm asset={asset} reference={reference}/></div></details>}
      {editable && admin && ['registered','inventory'].includes(asset.lifecycle) &&
        <details className="card pad section"><summary>Confirm duplicate record</summary>
          <p className="muted my-3">Verify the surviving asset contains the approved financial and technical information. Previous codes will point to the survivor. This record’s history stays available to authorized users.</p>
          <SubmitForm action={assetAction.bind(null,'confirm_duplicate')} label="Archive duplicate" danger confirm="Archive this duplicate and redirect its asset codes to the selected survivor?">
            <input type="hidden" name="id" value={id}/><input type="hidden" name="version" value={asset.version}/>
            <div className="form-grid"><Field label="Surviving asset internal ID" name="survivor" required/>
              <TextArea label="Resolution reason" name="reason" required maxLength={4000}/></div>
          </SubmitForm>
        </details>}
      {editable && tech && assigned && <details className="card pad section"><summary>Retire equipment</summary><div className="mt-3"><LifecycleForm asset={asset} action="retire"/></div></details>}
      {editable && tech && asset.lifecycle === 'retired' && <section className="card pad section"><h2 className="mb-3">Record physical disposal</h2><LifecycleForm asset={asset} action="dispose"/></section>}
      {editable && admin && asset.lifecycle === 'disposed' && <details className="card pad section"><summary>Archive equipment</summary>
        <p className="muted my-2">Physical and financial disposal must be complete before archival.</p><LifecycleForm asset={asset} action="archive"/></details>}
    </>}
    {tab === 'financial' && <>
      <section className="card pad"><h2 className="mb-3">Financial information</h2>
        {financial ? <Values entries={[
          ['Status',labelize(show(financial.financial_status))],['Purchase price',financial.purchase_price],['Currency',financial.currency],
          ['Acquisition date',day(financial.acquisition_date)],['Supplier',reference.suppliers.find((supplier) => supplier.id === financial.supplier_id)?.name],
          ['Purchase order',financial.purchase_order],['Invoice',financial.invoice],['Classification',financial.classification],
          ['Useful life (months)',financial.useful_life_months],['Salvage value',financial.salvage_value],['In service',day(financial.in_service_date)],
        ]}/> : <p className="muted">Accounting information has not been recorded for this asset.</p>}
        {editable && accounting && !financialClosed && <details className="mt-4" open={!financial}>
          <summary>{financial ? 'Edit financial information' : 'Add financial information'}</summary>
          <div className="mt-3"><FinanceForm assetId={id} financial={financial} suppliers={reference.suppliers}/></div></details>}
      </section>
      <section className="card pad section"><h2>Approved opening balances</h2>
        <p className="muted mb-3">Amounts are shown as of their approved dates.</p>
        {balances.length ? <div className="table-wrap"><table><thead><tr><th>As of</th><th>Currency</th><th>Annual depreciation</th><th>Accumulated depreciation</th><th>Net book value</th></tr></thead>
          <tbody>{balances.map((balance) => <tr key={day(balance.as_of)}><td>{day(balance.as_of)}</td>
            <td>{balance.currency}</td><td>{balance.annual_depreciation ?? '—'}</td><td>{balance.accumulated_depreciation ?? '—'}</td><td>{balance.net_book_value ?? '—'}</td></tr>)}</tbody></table></div>
          : <p className="muted">There is no approved opening balance.</p>}
        {editable && accounting && financial?.currency != null && !financialClosed && <details className="mt-4">
          <summary>Add or revise an opening balance</summary><div className="mt-3"><BalanceForm assetId={id} currency={show(financial.currency)}/></div></details>}
      </section>
      {financialDisposal && <section className="card pad section"><h2 className="mb-3">Financial disposal posting</h2>
        <Values entries={[[ 'Posted on',day(financialDisposal.date) ],['Posting reference',financialDisposal.reference],
          ['Proceeds',financialDisposal.proceeds],['Currency',financialDisposal.currency]]}/></section>}
      {editable && accounting && asset.lifecycle === 'disposed' && !financialClosed &&
        <section className="card pad section"><h2 className="mb-3">Financial disposal</h2><LifecycleForm asset={asset} action="post_disposal"/></section>}
    </>}
    {tab === 'technical' && <section className="card pad"><h2 className="mb-3">Technical information</h2>
      {summary ? <Values entries={[
        ['Condition',summary.condition && labelize(summary.condition)],['Operational status',summary.operational_status && labelize(summary.operational_status)],
        ...(technical ? [['Specifications',technical.specifications],['Warranty start',day(technical.warranty_start)],
          ['Warranty expires',day(technical.warranty_expires)],['Warranty provider',technical.warranty_provider],['Remarks',technical.remarks]] as [string,unknown][] : []),
      ]}/> : <p className="muted">Technical information has not been recorded for this asset.</p>}
      {editable && tech && <details className="mt-4" open={!technical}><summary>{technical ? 'Edit technical information' : 'Add technical information'}</summary>
        <div className="mt-3"><TechnicalForm assetId={id} technical={technical}
          specificationKeys={Object.keys(reference.categories.find((category) => category.id === asset.category_id)?.spec_fields ?? {})}/></div></details>}
    </section>}
    {tab === 'assignments' && <>
      {assignments.length ? <div className="card table-wrap"><table><thead><tr><th>Movement</th><th>Department</th><th>Location</th><th>Employee</th><th>From</th><th>Until</th></tr></thead>
        <tbody>{assignments.map((row) => <tr key={row.id}><td>{labelize(show(row.movement))}</td><td>{row.department}</td><td>{row.location}</td>
          <td>{row.employee ?? '—'}</td><td>{day(row.started_at)}</td><td>{row.ended_at ? day(row.ended_at) : 'Current'}</td></tr>)}</tbody></table></div>
        : <p className="card empty">No assignment history is available within your scope.</p>}
      {editable && tech && assigned && <section className="card pad section"><h2 className="mb-3">Record equipment movement</h2>
        <MovementForm asset={asset} reference={reference}/></section>}
    </>}
    {tab === 'maintenance' && <>
      {maintenance.length ? <div className="card pad">{maintenance.map((record) => <details key={record.id} className="py-3 border-b last:border-b-0">
        <summary>{labelize(show(record.kind))} · {day(record.opened_on)} · {record.closed_on ? 'Closed' : 'Open'}</summary>
        <Values entries={[[ 'Description',record.description ],['Outcome',record.outcome],['Closed on',day(record.closed_on)]]}/>
        {editable && tech && !record.closed_on && <div className="mt-3"><MaintenanceForm assetId={id} record={record}/></div>}
      </details>)}</div> : <p className="card empty">There are no maintenance records for this asset.</p>}
      {editable && tech && assigned && <section className="card pad section"><h2 className="mb-3">Open maintenance or repair</h2><MaintenanceForm assetId={id}/></section>}
    </>}
    {tab === 'activity' && <AuditTable rows={audit}/>}
  </>;
}
