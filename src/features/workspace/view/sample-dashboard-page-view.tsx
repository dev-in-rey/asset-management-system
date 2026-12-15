import { Shell } from '@/features/workspace/view/shell';
import { Dashboard } from '@/features/workspace/view/dashboard';
import Link from 'next/link';
import { sampleAssets } from '@/features/workspace/model/sample-assets';

export function SampleDashboardView({ sharePoint }: { sharePoint: boolean }) {
  return <Shell name="Read-only preview" preview current="/setup">
    <Dashboard sample recent={sampleAssets} sampleAction={sharePoint
      ? <Link className="btn btn-primary" href="/login">Sign in with Microsoft</Link> : undefined}
      metrics={{ total: 1284, deployed: 931, available: 242, inventory: 252,
      registered: 22, maintenance: 38, retired: 49, disposed: 30, incomplete: 21, reconciliation: 12 }}
      departments={[{ label: 'Operations',total: 443 },{ label: 'Finance',total: 267 },{ label: 'Technical Support',total: 246 },
        { label: 'Administration',total: 181 },{ label: 'Human Resources',total: 147 }]}/>
  </Shell>;
}
