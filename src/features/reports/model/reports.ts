import 'server-only';
import type { Filters } from '@/features/assets/model/types';
import type { Actor } from '@/features/auth/model/session';
import { identity } from '@/features/auth/model/access';
import { canReadFinancialAsset, granted } from '@/features/assets/model/sharepoint-policy';
import { DomainError } from '@/shared/server/errors';
import { bounded, one } from '@/shared/server/sharepoint/list-queries';
import { condition } from '@/shared/server/sharepoint/graph';
import { financeFilter, visibleSharePointAssets } from '@/features/assets/model/sharepoint-registry';

export type FinancialReport = { currency: string; as_of: string | null; asset_count: number;
  purchase_cost: string | null; accumulated: string | null; net_value: string | null; balance_count: number };
export type CostReport = { label: string; currency: string; total: string };
export const minor = (value: unknown) => value == null ? null : BigInt(String(value));
export const money = (value: bigint | null) => {
  if (value === null) return null;
  const cents = (value < 0n ? -value : value).toString().padStart(3,'0');
  return (value < 0n ? '-' : '')+cents.slice(0,-2)+'.'+cents.slice(-2);
};
export const add = (left: bigint | null, right: bigint | null) =>
  left===null && right===null ? null : (left ?? 0n)+(right ?? 0n);

export async function financeDetails(actor: Actor, filters: Filters, exportOnly = false) {
  const {grants} = await identity(actor);
  if (!granted(grants,['accounting','financial_read'])) throw new DomainError('Financial report access is required.',403);
  const assets = await visibleSharePointAssets(actor,{...filters,acquiredFrom:undefined,acquiredTo:undefined},exportOnly);
  const selected = assets.filter(({item})=>canReadFinancialAsset(grants,String(item.fields.DepartmentGuid),false) && !item.fields.ArchivedAt);
  const rows = [];
  for (let start=0;start<selected.length;start+=8) {
    rows.push(...await Promise.all(selected.slice(start,start+8).map(async ({row})=>{
      const finance = (await one('AssetFinance','AssetGuid',row.id))?.fields;
      if (!finance || !financeFilter(finance,filters)) return null;
      const balances = await bounded('FinancialBalances',condition('AssetGuid','eq',row.id));
      const balance = balances.sort((a,b)=>String(b.fields.AsOfDateIso).localeCompare(String(a.fields.AsOfDateIso)) ||
        Number(b.fields.Revision)-Number(a.fields.Revision))[0]?.fields;
      return {row,finance,balance};
    })));
  }
  return rows.filter((row)=>row!==null);
}

export function aggregateFinance(details: Awaited<ReturnType<typeof financeDetails>>): FinancialReport[] {
  const groups = new Map<string,{currency:string; date:string|null; assets:number; balances:number;
    cost:bigint|null; accumulated:bigint|null; value:bigint|null}>();
  for (const {finance,balance} of details) {
    const currency = String(finance.CurrencyCode ?? 'Unspecified');
    const date = balance ? String(balance.AsOfDateIso) : null;
    const key = JSON.stringify([currency,date]);
    const group = groups.get(key) ?? {currency,date,assets:0,balances:0,cost:null,accumulated:null,value:null};
    group.assets++;
    if (balance) group.balances++;
    group.cost = add(group.cost,minor(finance.PurchasePriceMinor));
    group.accumulated = add(group.accumulated,minor(balance?.AccumulatedDepreciationMinor));
    group.value = add(group.value,minor(balance?.NetBookValueMinor));
    groups.set(key,group);
  }
  return [...groups.values()].sort((a,b)=>a.currency.localeCompare(b.currency) || (b.date ?? '').localeCompare(a.date ?? ''))
    .map((group)=>({currency:group.currency,as_of:group.date,asset_count:group.assets,balance_count:group.balances,
      purchase_cost:money(group.cost),accumulated:money(group.accumulated),net_value:money(group.value)}));
}

export async function financialBalances(actor: Actor, filters: Filters) {
  return aggregateFinance(await financeDetails(actor,filters));
}
