import Link from 'next/link';
import { Plus } from 'lucide-react';
import { requireActor } from '@/modules/auth';
import { assetPage, hasGrant, identity, listReferenceFilters, referenceData } from '@/modules/assets';
import { DomainError } from '@/modules/database';
import { sharePointRegistrationEnabled } from '@/modules/data-provider';
import { PageHead } from '@/components/fields';
import { AssetTable, filterUrl } from '@/components/asset-table';
import { RegistryFilter } from '@/components/registry-filter';

export const metadata = { title: 'Asset registry' };

export default async function Assets({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) {
  const actor = await requireActor();
  const [{ grants }, references, params] = await Promise.all([identity(actor),referenceData(actor),searchParams]);
  const canFinance = !actor.tenant && (hasGrant(grants,'accounting') || hasGrant(grants,'financial_read'));
  const canTechnical = ['admin','technical','viewer'].some((role) => hasGrant(grants,role));
  const canRegister = (!actor.tenant || sharePointRegistrationEnabled()) && ['accounting','technical'].some((role) => hasGrant(grants,role));
  const { filters, error } = listReferenceFilters(params);
  const page = await assetPage(actor,filters).catch((error: unknown) => {
    if (error instanceof DomainError) return {rows:[],nextCursor:null,problem:error.message};
    throw error;
  });
  return <>
    <PageHead title="Asset registry" description="Search the equipment inventory and open an asset’s unified record.">
      {canRegister && <Link className="btn btn-primary" href="/assets/new"><Plus size={17} aria-hidden/>Register asset</Link>}
    </PageHead>
    {error && <p className="notice error" role="alert">{error}</p>}
    {'problem' in page && <p className="notice error" role="alert">{page.problem}</p>}
    <RegistryFilter filters={filters} {...references} canFinance={canFinance} canTechnical={canTechnical}/>
    <AssetTable rows={page.rows}/>
    {page.nextCursor && <div className="actions mt-3"><Link className="btn" href={filterUrl('/assets',filters,{ cursor: page.nextCursor })}>Next page</Link></div>}
  </>;
}
