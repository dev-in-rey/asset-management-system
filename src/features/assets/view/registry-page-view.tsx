import Link from 'next/link';
import { Plus } from 'lucide-react';
import { PageHead } from '@/shared/ui/fields';
import { RefreshButton } from '@/shared/ui/form';
import { AssetTable, filterUrl } from '@/features/assets/view/asset-table';
import { RegistryFilter } from '@/features/assets/view/registry-filter';
import type { assetPage, referenceData } from '@/features/assets/model/assets';
import type { Filters } from '@/features/assets/model/types';

export function RegistryView({ filters, error, page, references, canFinance, canTechnical, canRegister, canConnect }: {
  filters: Filters; error?: string;
  page: Awaited<ReturnType<typeof assetPage>> | { problem: string; status: number };
  references: Pick<Awaited<ReturnType<typeof referenceData>>, 'departments' | 'categories' | 'locations'> & { unavailable: string[] };
  canFinance: boolean; canTechnical: boolean; canRegister: boolean; canConnect: boolean;
}) {
  const filtered = Object.entries(filters).some(([key,value]) => key !== 'cursor' && Boolean(value));
  return <>
    <PageHead title="Asset registry" description="Search the equipment inventory and open an asset’s unified record.">
      {canRegister && <Link className="btn btn-primary" href="/assets/new"><Plus size={17} aria-hidden/>Register asset</Link>}
      {canConnect && <Link className="btn" href="/sharepoint/connect">SharePoint connection</Link>}
    </PageHead>
    {error && <p className="notice error" role="alert">{error}</p>}
    {references.unavailable.length > 0 && <p className="notice" role="status">
      Some filter options are temporarily unavailable ({references.unavailable.join(', ')}).
    </p>}
    <RegistryFilter filters={filters} {...references} canFinance={canFinance} canTechnical={canTechnical}/>
    {'problem' in page ? <div className="notice error">
      <p role="alert">{page.problem}</p>
      {page.status === 400 && filters.cursor && <Link className="btn mt-3"
        href={filterUrl('/assets', { ...filters, cursor: undefined })}>Restart search</Link>}
      {page.status >= 500 && <div className="mt-3"><RefreshButton label="Try again"/></div>}
    </div>
      : page.rows.length ? <AssetTable rows={page.rows}/>
        : <p className="card empty">{page.nextCursor ? 'No visible assets on this page. Continue to check the next page.'
          : filters.cursor ? 'No more accessible assets in this selection.'
            : filtered ? 'No assets match the selected filters.' : 'No accessible assets are available.'}</p>}
    {!('problem' in page) && page.nextCursor && <div className="actions mt-3"><Link className="btn"
      href={filterUrl('/assets',filters,{ cursor: page.nextCursor })}>Next page</Link></div>}
  </>;
}
