import type { ReactNode } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Plus } from 'lucide-react';
import type { AssetRow } from '@/modules/assets';
import { AssetTable } from './asset-table';
import { PageHead } from './fields';

export type Metrics = { total: number; registered: number; inventory: number; deployed: number; available: number; maintenance: number;
  retired: number; disposed: number; incomplete: number; reconciliation: number };
export type Breakdown = { label: string; total: number };

export function BarList({ values }: { values: Breakdown[] }) {
  const max = Math.max(1,...values.map((item) => item.total));
  if (!values.length) return <p className="muted mt-3">No records to display.</p>;
  return <div className="bar-list">{values.map(({ label, total }) =>
    <div key={label}><div className="bar-label"><span>{label}</span><strong>{total.toLocaleString()}</strong></div>
      <div className="track" aria-hidden><span style={{ width: `${total / max * 100}%` }}/></div></div>)}</div>;
}

export function Dashboard({ metrics, departments, recent, register, reconcile, sample = false, children }: {
  metrics: Metrics; departments: Breakdown[]; recent: AssetRow[]; register?: boolean; reconcile?: boolean; sample?: boolean; children?: ReactNode;
}) {
  const totals = [
    ['Total assets', metrics.total, '/assets'], ['Deployed', metrics.deployed, '/assets?lifecycle=deployed'],
    ['Available', metrics.available, '/assets?attention=available'], ['Under maintenance', metrics.maintenance, '/assets?attention=maintenance'],
  ] as const;
  const outstanding = [
    ['Incomplete records',metrics.incomplete,'/assets?attention=incomplete'],
    ...(reconcile || sample ? [['Open reconciliation issues',metrics.reconciliation,'/imports?queue=1'] as const] : []),
    ['Retired',metrics.retired,'/assets?lifecycle=retired'],['Disposed',metrics.disposed,'/assets?lifecycle=disposed'],
  ] as const;
  return <>
    <PageHead title="Asset overview" description="Monitor equipment, lifecycle status, and records that need attention.">
      {register && <Link href="/assets/new" className="btn btn-primary"><Plus size={17} aria-hidden/>Register asset</Link>}
    </PageHead>
    {sample && <p className="notice">You’re viewing sample data. Connect a data source to sign in and view your organization’s records.</p>}
    <div className="card metric-grid">{totals.map(([label,value,href]) => <div className="pad metric" key={label}>
      {sample ? <span className="metric-head">{label}</span> : <Link className="metric-head" href={href}>{label}<ArrowUpRight size={15} aria-hidden/></Link>}
      <strong>{value.toLocaleString()}</strong>
    </div>)}</div>
    <div className="grid-two section">
      <section className="card pad"><h2>Assets by department</h2><BarList values={departments}/></section>
      <section className="card pad"><h2>Records to review</h2>
        <div className="mt-2">{outstanding.map(([label,count,href]) => <div className="list-line" key={label}>
          {sample ? <span>{label}</span> : <Link href={href}>{label}</Link>}<strong>{count.toLocaleString()}</strong>
        </div>)}</div>
        <details className="mt-4"><summary>Lifecycle distribution</summary><BarList values={[
          { label: 'Registered', total: metrics.registered },
          { label: 'Deployed', total: metrics.deployed }, { label: 'In inventory', total: metrics.inventory },
          { label: 'Retired', total: metrics.retired }, { label: 'Disposed', total: metrics.disposed },
        ]}/></details></section>
    </div>
    {children}
    <section className="section" id="registry"><div className="section-title"><h2>Recently updated assets</h2>
      {!sample && <Link href="/assets">View asset registry</Link>}</div><AssetTable rows={recent} link={!sample}/></section>
  </>;
}
