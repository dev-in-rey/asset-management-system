import Link from 'next/link';
import { AssetTable } from '@/features/assets/view/asset-table';
import { Field, PageHead } from '@/shared/ui/fields';
import { Shell } from '@/features/workspace/view/shell';
import type { AssetRow } from '@/features/assets/model/types';

export function SampleRegistryView({ query, rows, sharePoint }: { query: string; rows: AssetRow[]; sharePoint: boolean }) {
  return <Shell name="Read-only preview" preview current="/setup/registry">
    <PageHead title="Asset registry" description="Search sample equipment records.">
      {sharePoint && <Link className="btn btn-primary" href="/login">Sign in with Microsoft</Link>}
    </PageHead>
    <form action="/setup/registry" className="card filter" role="search">
      <div className="form-grid">
        <Field label="Search sample assets" name="q" defaultValue={query} maxLength={160}/>
        <div className="actions"><button className="btn btn-primary">Search</button>
          {query && <Link href="/setup/registry" className="btn">Clear</Link>}</div>
      </div>
    </form>
    <AssetTable rows={rows} link={false}/>
  </Shell>;
}
