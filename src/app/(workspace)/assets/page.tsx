import Link from 'next/link';
import { Plus } from 'lucide-react';
import { requireActor } from '@/modules/auth';
import { assets, hasGrant, identity, listReferenceFilters, referenceData } from '@/modules/assets';
import { PageHead } from '@/components/fields';
import { AssetTable, filterUrl } from '@/components/asset-table';
import { RegistryFilter } from '@/components/registry-filter';

export const metadata = { title: 'Asset registry' };

export default async function Assets({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) {
  const actor = await requireActor();
  const [{ grants }, references, params] = await Promise.all([identity(actor),referenceData(actor),searchParams]);
  const canFinance = hasGrant(grants,'accounting') || hasGrant(grants,'financial_read');
  const canTechnical = ['admin','technical','viewer'].some((role) => hasGrant(grants,role));
  const canRegister = ['accounting','technical'].some((role) => hasGrant(grants,role));
  const { filters, error } = listReferenceFilters(params);
  const rows = await assets(actor,filters);
  return <>
    <PageHead title="Asset registry" description="Search the equipment inventory and open an asset’s unified record.">
      {canRegister && <Link className="btn btn-primary" href="/assets/new"><Plus size={17} aria-hidden/>Register asset</Link>}
    </PageHead>
    {error && <p className="notice error" role="alert">{error}</p>}
    <RegistryFilter filters={filters} {...references} canFinance={canFinance} canTechnical={canTechnical}/>
    <AssetTable rows={rows.slice(0,25)}/>
    {rows.length > 25 && <div className="actions mt-3"><Link className="btn" href={filterUrl('/assets',filters,{ cursor: rows[24].id })}>Next page</Link></div>}
  </>;
}
