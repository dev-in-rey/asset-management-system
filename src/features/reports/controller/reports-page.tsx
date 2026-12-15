import { z } from 'zod';
import { requireActor } from '@/features/auth/controller/require-actor';
import { assetDetail, assetPage, referenceData } from '@/features/assets/model/assets';
import { hasGrant } from '@/features/auth/model/grants';
import { identity } from '@/features/auth/model/access';
import { listReferenceFilters } from '@/features/assets/model/filters';
import { financialBalances } from '@/features/reports/model/reports';
import { filterUrl } from '@/features/assets/view/asset-table';
import { ReportsView } from '../view/reports-page-view';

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
  const inventory = type === 'inventory' ? await assetPage(actor,filters) : {rows:[],nextCursor:null};
  const balances = type === 'financial' ? await financialBalances(actor, filters) : [];
  const exportUrl = filterUrl('/api/v1/reports/export',{ ...filters,cursor: undefined },{ type, ...(history ? { id: history.asset.id } : {}) });
  return <ReportsView type={type} filters={filters} error={error} references={references} finance={finance}
    technical={technical} canExport={canExport} history={history} inventory={inventory.rows} nextCursor={inventory.nextCursor} balances={balances} exportUrl={exportUrl}/>;
}
