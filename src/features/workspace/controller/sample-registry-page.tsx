import { sampleAssets } from '@/features/workspace/model/sample-assets';
import { SampleRegistryView } from '../view/sample-registry-page-view';

export default async function SampleRegistry({ searchParams }: { searchParams: Promise<{q?: string | string[]}> }) {
  const params = await searchParams;
  const query = typeof params.q === 'string' ? params.q.trim().slice(0,160) : '';
  const term = query.toLowerCase();
  const rows = sampleAssets.filter((asset) => [asset.name,asset.code,asset.department,asset.category,asset.location]
    .some((value) => value?.toLowerCase().includes(term)));
  return <SampleRegistryView query={query} rows={rows} sharePoint/>;
}
