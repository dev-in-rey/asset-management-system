import Link from 'next/link';
import { PageHead } from '@/shared/ui/fields';
import { AssetIdentityForm } from '@/features/assets/view/asset-forms';
import type { referenceData } from '@/features/assets/model/assets';

export function RegistrationView({ allowed, reference }: { allowed: boolean; reference: Awaited<ReturnType<typeof referenceData>> }) {
  return <><PageHead title="Register asset" description="Create the shared equipment record. Add financial or technical information after registration.">
    <Link href="/assets" className="btn">Back to registry</Link></PageHead>
    {!allowed ? <p className="notice error">Asset registration requires Accounting or Technical Support access.</p>
      : !reference.departments.some((item) => item.active) || !reference.categories.some((item) => item.active)
        ? <p className="notice">An administrator must create an active department and asset category before registration.</p>
        : <section className="card pad"><AssetIdentityForm reference={reference}/></section>}
  </>;
}
