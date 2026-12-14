import Link from 'next/link';
import { z } from 'zod';
import { requireActor } from '@/modules/auth';
import { assetDetail, assets, hasGrant, identity, listReferenceFilters, referenceData } from '@/modules/assets';
import { database } from '@/modules/database';
import { financeRows } from '@/modules/reports';
import { AssetTable, filterUrl } from '@/components/asset-table';
import { PageHead } from '@/components/fields';
import { RegistryFilter } from '@/components/registry-filter';
import { FinanceTable, day } from '@/components/report-tables';
import { PrintButton } from '@/components/form';

export const metadata = { title: 'Reports' };

export default async function Reports({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) {
  const [actor,params] = await Promise.all([requireActor(), searchParams]);
  const [{grants},references] = await Promise.all([identity(actor),referenceData(actor)]);
  const finance = hasGrant(grants,'accounting') || hasGrant(grants,'financial_read');
  const technical = ['admin','technical','viewer'].some((role) => hasGrant(grants,role));
  const canExport = hasGrant(grants,'export');
  const type = params.type === 'financial' && finance ? 'financial' : params.type === 'history' ? 'history' : 'inventory';
  const { filters,error } = listReferenceFilters(params);
  const history = type === 'history' && typeof params.id === 'string' && z.uuid().safeParse(params.id).success
    ? await assetDetail(actor,params.id) : null;
  const inventory = type === 'inventory' ? await assets(actor,filters) : [];
  const balances = type === 'financial' ? await database(actor,(sql) => financeRows(sql,filters)) : [];
  const exportUrl = filterUrl('/api/v1/reports/export',{ ...filters,cursor: undefined },{ type, ...(history ? { id: history.asset.id } : {}) });
  return <>
    <PageHead title={history ? `Asset history · ${history.asset.name}` : 'Reports'}
      description="Review and export information within your access scope.">
      {canExport && (type !== 'history' || history) && <Link className="btn" href={exportUrl}>Download CSV</Link>}<PrintButton/>
    </PageHead>
    <nav className="tabs no-print" aria-label="Report types"><Link href="/reports" aria-current={type === 'inventory' ? 'page' : undefined}>Department inventory</Link>
      {finance && <Link href="/reports?type=financial" aria-current={type === 'financial' ? 'page' : undefined}>Financial assets</Link>}
      {type === 'history' && <Link href={filterUrl('/reports',{}, {type:'history',id:history?.asset.id ?? ''})} aria-current="page">Individual asset history</Link>}
    </nav>
    {error && <p className="notice error" role="alert">{error}</p>}
    {type !== 'history' && <RegistryFilter filters={filters} {...references} canFinance={finance} canTechnical={technical} reports finance={type==='financial'}/>}
    {type === 'inventory' && <><AssetTable rows={inventory.slice(0,25)}/>{inventory.length > 25 &&
      <p className="mt-3 no-print"><Link href={filterUrl('/reports',filters,{cursor:inventory[24].id})} className="btn">Next page</Link></p>}</>}
    {type === 'financial' && <><p className="muted mb-3">Balances use the latest approved date for each asset. Acquisition totals are grouped by currency and balance date.</p>
      <FinanceTable rows={balances}/></>}
    {type === 'history' && (history ? <>
      <section className="card pad"><h2>Asset record</h2><p>{history.asset.code ?? 'Legacy asset'} · {history.asset.department} · {history.asset.lifecycle}</p></section>
      <section className="section"><div className="section-title"><h2>Assignment history</h2></div>
        {history.assignments.length ? <div className="card table-wrap"><table><thead><tr><th>Movement</th><th>Department</th><th>Location</th><th>Employee</th><th>Started</th><th>Ended</th></tr></thead>
          <tbody>{history.assignments.map((row) => <tr key={row.id}><td>{row.movement}</td><td>{row.department}</td><td>{row.location}</td>
            <td>{row.employee ?? '—'}</td><td>{day(row.started_at)}</td><td>{row.ended_at ? day(row.ended_at) : 'Current'}</td></tr>)}</tbody></table></div>
          : <p className="card empty">No assignments are visible for this asset.</p>}</section>
      {history.maintenance.length > 0 && <section className="card pad section"><h2>Maintenance history</h2>{history.maintenance.map((row) =>
        <div className="list-line" key={row.id}><span>{row.kind} · {row.description}</span><span>{day(row.opened_on)}</span></div>)}</section>}
      <section className="card pad section"><h2>Activity history</h2>{history.audit.length ? history.audit.map((row) =>
        <div className="list-line" key={row.id}><span>{row.action}</span><span>{new Date(row.occurred_at).toISOString()}</span></div>)
        : <p className="muted">No activity is visible for this asset.</p>}</section>
    </> : <p className="notice error">This asset is unavailable within your access scope.</p>)}
  </>;
}
