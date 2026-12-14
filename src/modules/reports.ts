import 'server-only';
import type postgres from 'postgres';
import type { Actor } from './auth';
import { database } from './database';
import type { AssetRow, Filters } from './assets';
import type { Breakdown, Metrics } from '@/components/dashboard';

export type FinancialReport = { currency: string; as_of: string | null; asset_count: number;
  purchase_cost: string | null; accumulated: string | null; net_value: string | null; balance_count: number };
export type CostReport = { label: string; currency: string; total: string };

export function financeRows(sql: postgres.TransactionSql, filters: Filters, exportOnly = false) {
  return sql<FinancialReport[]>`
    select coalesce(f.currency,'Unspecified') currency,b.as_of::text as_of,count(*)::int asset_count,
      sum(f.purchase_price)::text purchase_cost,sum(b.accumulated_depreciation)::text accumulated,
      sum(b.net_book_value)::text net_value,count(b.asset_id)::int balance_count
    from itams.asset_financial_details f join itams.assets a on a.id=f.asset_id
    left join lateral (select * from itams.financial_balances balance where balance.asset_id=f.asset_id
      order by as_of desc,revision desc limit 1) b on true
    where a.archived_at is null
      and (${!exportOnly} or itams.has_role(array['export'],a.department_id))
      and (${filters.department ?? null}::uuid is null or a.department_id=${filters.department ?? null}::uuid)
      and (${filters.category ?? null}::uuid is null or a.category_id=${filters.category ?? null}::uuid)
      and (${filters.acquiredFrom ?? null}::date is null or f.acquisition_date>=${filters.acquiredFrom ?? null}::date)
      and (${filters.acquiredTo ?? null}::date is null or f.acquisition_date<=${filters.acquiredTo ?? null}::date)
    group by f.currency,b.as_of order by f.currency,b.as_of desc nulls last`;
}

export function dashboardData(actor: Actor, financial: boolean, technical: boolean) {
  return database(actor, async (sql) => {
    const [metrics] = await sql<Metrics[]>`
      with visible as materialized (
        select lifecycle,itams.asset_health(id) health from itams.assets where archived_at is null
      ) select count(*)::int total,
        count(*) filter(where lifecycle='deployed')::int deployed,
        count(*) filter(where lifecycle='inventory' and not (health->>'unavailable')::boolean)::int available,
        count(*) filter(where lifecycle='inventory')::int inventory,
        count(*) filter(where lifecycle='registered')::int registered,
        count(*) filter(where lifecycle='retired')::int retired,
        count(*) filter(where lifecycle='disposed')::int disposed,
        count(*) filter(where (health->>'maintenance')::boolean)::int maintenance,
        count(*) filter(where (health->>'incomplete')::boolean)::int incomplete,
        itams.reconciliation_count()::int reconciliation from visible`;
    const departments = await sql<Breakdown[]>`select d.name label,count(*)::int total from itams.assets a
      join itams.departments d on d.id=a.department_id where a.archived_at is null
      group by d.id,d.name order by count(*) desc,d.name limit 8`;
    const recent = await sql<AssetRow[]>`
      select a.id,a.name,a.serial,a.lifecycle,a.archived_at,c.display_code code,cat.name category,d.name department,
        l.name location,null employee,null operational_status,(itams.asset_health(a.id)->>'incomplete')::boolean incomplete,
        (itams.asset_health(a.id)->>'maintenance')::boolean maintenance
      from itams.assets a join itams.asset_categories cat on cat.id=a.category_id
      join itams.departments d on d.id=a.department_id left join itams.asset_codes c on c.asset_id=a.id and c.is_current
      left join itams.asset_assignments x on x.asset_id=a.id and x.ended_at is null
      left join itams.locations l on l.id=x.location_id
      where a.archived_at is null order by a.updated_at desc,a.id limit 6`;
    const financialRows = financial ? await financeRows(sql,{}) : [];
    const costGroups = financial ? await sql<CostReport[]>`
      select coalesce(d.name,'Unspecified') label,f.currency,sum(f.purchase_price)::text total
      from itams.asset_financial_details f join itams.assets a on a.id=f.asset_id
      join itams.departments d on d.id=a.department_id where a.archived_at is null and f.purchase_price is not null
      group by d.name,f.currency order by d.name,f.currency` : [];
    const categoryCosts = financial ? await sql<CostReport[]>`
      select cat.name label,f.currency,sum(f.purchase_price)::text total from itams.asset_financial_details f
      join itams.assets a on a.id=f.asset_id join itams.asset_categories cat on cat.id=a.category_id
      where a.archived_at is null and f.purchase_price is not null group by cat.name,f.currency order by cat.name,f.currency` : [];
    const acquiredYears = financial ? await sql<Breakdown[]>`
      select extract(year from f.acquisition_date)::text label,count(*)::int total
      from itams.asset_financial_details f join itams.assets a on a.id=f.asset_id
      where a.archived_at is null and f.acquisition_date is not null group by 1 order by 1 desc limit 8` : [];
    const condition = technical ? await sql<Breakdown[]>`
      select coalesce(t.condition,'Unknown') label,count(*)::int total from itams.assets a
      left join itams.asset_technical_details t on t.asset_id=a.id where a.archived_at is null group by 1 order by 2 desc` : [];
    const operational = technical ? await sql<Breakdown[]>`
      select coalesce(t.operational_status,'unknown') label,count(*)::int total from itams.assets a
      left join itams.asset_technical_details t on t.asset_id=a.id where a.archived_at is null group by 1 order by 2 desc` : [];
    const locations = technical ? await sql<Breakdown[]>`
      select coalesce(l.name,'Unlocated') label,count(*)::int total from itams.assets a
      left join itams.asset_assignments x on x.asset_id=a.id and x.ended_at is null
      left join itams.locations l on l.id=x.location_id where a.archived_at is null group by 1 order by 2 desc limit 8` : [];
    const employees = technical ? await sql<Breakdown[]>`
      select coalesce(e.name||' ('||e.code||')','Unassigned') label,count(*)::int total from itams.assets a
      left join itams.asset_assignments x on x.asset_id=a.id and x.ended_at is null
      left join itams.employees e on e.id=x.employee_id where a.archived_at is null and a.lifecycle not in ('retired','disposed')
      group by 1 order by 2 desc limit 8` : [];
    const maintenance = technical ? await sql<Breakdown[]>`
      select kind||case when closed_on is null then ' open' else ' completed' end label,count(*)::int total
      from itams.asset_maintenance_records group by 1 order by 1` : [];
    return { metrics, departments, recent, financialRows, costGroups, categoryCosts, acquiredYears,
      condition, operational, locations, employees, maintenance };
  });
}

export function csvCell(value: unknown) {
  let text = value == null ? '' : String(value);
  if (typeof value === 'string' && (/^[\t\r\n]/.test(text) || /^\s*[=+\-@＝＋－＠]/u.test(text))) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function csv(headers: string[], rows: unknown[][]) {
  return [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
}
