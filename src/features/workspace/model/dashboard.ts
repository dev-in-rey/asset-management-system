import 'server-only';
import type { Actor } from '@/features/auth/model/session';
import { visibleSharePointAssets } from '@/features/assets/model/sharepoint-registry';
import { aggregateFinance, financeDetails, minor, money, type CostReport } from '@/features/reports/model/reports';
import { listImports } from '@/features/imports/model/imports';
import type { Breakdown, Metrics } from './dashboard-types';

function breakdown(values: string[], limit = 8): Breakdown[] {
  const counts = new Map<string,number>();
  for (const value of values) counts.set(value,(counts.get(value) ?? 0)+1);
  return [...counts].map(([label,total])=>({label,total})).sort((a,b)=>b.total-a.total || a.label.localeCompare(b.label)).slice(0,limit);
}

export async function dashboardData(actor: Actor, financial: boolean, technical: boolean) {
  const [assets,finance,imports] = await Promise.all([visibleSharePointAssets(actor,{}),
    financial ? financeDetails(actor,{}) : [], listImports(actor,true)]);
  const rows = assets.map(({row})=>row);
  const count = (lifecycle:string)=>rows.filter((row)=>row.lifecycle===lifecycle).length;
  const metrics: Metrics = {total:rows.length,deployed:count('deployed'),inventory:count('inventory'),registered:count('registered'),
    retired:count('retired'),disposed:count('disposed'),available:assets.filter(({item,row})=>row.lifecycle==='inventory' && !item.fields.Unavailable).length,
    maintenance:rows.filter((row)=>row.maintenance).length,incomplete:rows.filter((row)=>row.incomplete).length,
    reconciliation:imports.reduce((sum,batch)=>sum+batch.open_issues,0)};
  const costs = (key:'department'|'category'):CostReport[] => {
    const totals = new Map<string,{label:string;currency:string;sum:bigint}>();
    for (const {row,finance:fields} of finance) {
      if (fields.PurchasePriceMinor==null) continue;
      const label = row[key];
      const currency = String(fields.CurrencyCode ?? 'Unspecified');
      const group = JSON.stringify([label,currency]);
      const sum = (totals.get(group)?.sum ?? 0n)+(minor(fields.PurchasePriceMinor) ?? 0n);
      totals.set(group,{label,currency,sum});
    }
    return [...totals.values()].map(({label,currency,sum})=>({label,currency,total:money(sum) ?? '0.00'}));
  };
  return {metrics,departments:breakdown(rows.map((row)=>row.department)),
    recent:assets.sort((a,b)=>String(b.item.fields.Modified).localeCompare(String(a.item.fields.Modified))).slice(0,6).map(({row})=>row),
    financialRows:aggregateFinance(finance),costGroups:costs('department'),categoryCosts:costs('category'),
    acquiredYears:breakdown(finance.flatMap(({finance:fields})=>fields.AcquisitionDateIso?[String(fields.AcquisitionDateIso).slice(0,4)]:[])),
    condition:technical ? breakdown(assets.map(({item})=>String(item.fields.ConditionSummary ?? 'Unknown'))) : [],
    operational:technical ? breakdown(rows.map((row)=>row.operational_status ?? 'unknown')) : [],
    locations:technical ? breakdown(rows.map((row)=>row.location ?? 'Unlocated')) : [],
    employees:technical ? breakdown(rows.filter((row)=>!['retired','disposed'].includes(row.lifecycle)).map((row)=>row.employee ?? 'Unassigned')) : [],
    maintenance:technical ? breakdown(rows.filter((row)=>row.maintenance).map(()=> 'Open maintenance')) : []};
}
