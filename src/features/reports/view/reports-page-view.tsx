import Link from 'next/link';
import { AssetTable, filterUrl } from '@/features/assets/view/asset-table';
import { PageHead } from '@/shared/ui/fields';
import { RegistryFilter } from '@/features/assets/view/registry-filter';
import { FinanceTable } from '@/features/reports/view/finance-table';
import { day } from '@/shared/ui/format';
import { PrintButton } from '@/shared/ui/form';
import type { AssetRow, Filters } from '@/features/assets/model/types';
import type { assetDetail, referenceData } from '@/features/assets/model/assets';
import type { FinancialReport } from '../model/reports';

export function ReportsView({ type, filters, error, references, finance, technical, canExport, history, inventory, nextCursor, balances, exportUrl }: {
  type: 'inventory' | 'financial' | 'history'; filters: Filters; error?: string;
  references: Awaited<ReturnType<typeof referenceData>>; finance: boolean; technical: boolean; canExport: boolean;
  history: Awaited<ReturnType<typeof assetDetail>>; inventory: AssetRow[]; nextCursor: string | null; balances: FinancialReport[]; exportUrl: string;
}) {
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
    {type === 'inventory' && <><AssetTable rows={inventory.slice(0,25)}/>{nextCursor &&
      <p className="mt-3 no-print"><Link href={filterUrl('/reports',filters,{cursor:nextCursor})} className="btn">Next page</Link></p>}</>}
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
