import 'server-only';
import { z } from 'zod';
import { identity } from '@/features/auth/model/access';
import { hasGrant } from '@/features/auth/model/grants';
import type { Actor } from '@/features/auth/model/session';
import { assetDetail } from '@/features/assets/model/assets';
import { visibleSharePointAssets } from '@/features/assets/model/sharepoint-registry';
import type { Filters } from '@/features/assets/model/types';
import { DomainError } from '@/shared/server/errors';
import { csv } from '@/shared/server/csv';
import { audit } from '@/shared/server/sharepoint/writes';
import { aggregateFinance, financeDetails } from './reports';

export async function exportReport(actor: Actor, type: 'inventory' | 'financial' | 'history', filters: Filters, assetId?: string) {
  const {user,grants} = await identity(actor);
  if (!user || !hasGrant(grants,'export')) throw new DomainError('You do not have permission to export records.',403);
  async function result(headings: string[], rows: unknown[][]) {
    await audit({actor:user!.id,roles:grants.map((grant)=>grant.role_id),domain:'admin',action:'report.export',
      after:{type,count:rows.length}});
    return csv(headings,rows);
  }
  if (type==='financial') {
    const rows = aggregateFinance(await financeDetails(actor,filters,true));
    return result(['Currency','Balance date','Asset count','Opening balances','Acquisition cost','Accumulated depreciation','Net book value'],
      rows.map((r)=>[r.currency,r.as_of,r.asset_count,r.balance_count,r.purchase_cost,r.accumulated,r.net_value]));
  }
  if (type==='history') {
    const detail = await assetDetail(actor,z.uuid().parse(assetId),true);
    if (!detail || !hasGrant(grants,'export',detail.asset.department_id)) throw new DomainError('Asset is unavailable for export.',404);
    const {asset,assignments,audit:events} = detail;
    const rows = [
      ...assignments.map((r)=>[asset.code,asset.name,r.movement,r.started_at,r.department,r.location,r.employee,r.ended_at]),
      ...events.map((r)=>[asset.code,asset.name,r.action,r.occurred_at,null,null,null,null]),
    ].sort((a,b)=>String(b[3]).localeCompare(String(a[3])));
    return result(['Asset code','Asset name','Event','Time','Department','Location','Employee','Until'],rows);
  }
  const rows = await visibleSharePointAssets(actor,filters,true);
  return result(['Asset code','Equipment','Serial number','Category','Department','Location','Employee','Lifecycle','Operational status'],
    rows.map(({row:r})=>[r.code,r.name,r.serial,r.category,r.department,r.location,r.employee,r.lifecycle,r.operational_status]));
}
