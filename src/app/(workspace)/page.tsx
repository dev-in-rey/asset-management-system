import { requireActor } from '@/modules/auth';
import { redirect } from 'next/navigation';
import { identity, hasGrant } from '@/modules/assets';
import { dashboardData } from '@/modules/reports';
import { BarList, Dashboard } from '@/components/dashboard';
import { labelize } from '@/components/fields';
import { FinanceTable } from '@/components/report-tables';

export default async function Home() {
  const actor = await requireActor();
  if (actor.tenant) redirect('/assets');
  const { grants } = await identity(actor);
  const financial = hasGrant(grants,'accounting') || hasGrant(grants,'financial_read');
  const technical = hasGrant(grants,'technical');
  const data = await dashboardData(actor,financial,technical);
  const reconciliation = ['admin','accounting','technical'].some((role) => hasGrant(grants,role));
  return <Dashboard {...data} register={hasGrant(grants,'accounting') || technical} reconcile={reconciliation}>
    {financial && <section className="section"><div className="section-title"><h2>Financial overview</h2></div>
      <FinanceTable rows={data.financialRows}/><div className="grid-two section">
        {[[data.costGroups,'Acquisition cost by department'],[data.categoryCosts,'Acquisition cost by category']].map(([rows,title]) =>
          <section className="card pad" key={title as string}><h3>{title as string}</h3>
            {(typeof rows !== 'string') && (rows.length ? rows.map((item) => <div className="list-line" key={item.label+item.currency}>
              <span>{item.label}</span><strong>{item.currency} {item.total}</strong></div>) : <p className="muted">No acquisition costs recorded.</p>)}
          </section>)}
        <section className="card pad"><h3>Acquisitions by year</h3><BarList values={data.acquiredYears}/></section>
      </div></section>}
    {technical && <section className="section"><div className="section-title"><h2>Technical overview</h2></div>
      <div className="grid-two">{([
        ['Equipment condition',data.condition],['Operational status',data.operational],['Locations',data.locations],
        ['Employee assignments',data.employees],['Maintenance and repair',data.maintenance],
      ] as const).map(([title,values]) => <section className="card pad" key={title}><h3>{title}</h3>
        <BarList values={values.map((item) => ({ ...item, label: labelize(item.label) }))}/></section>)}</div>
    </section>}
  </Dashboard>;
}
