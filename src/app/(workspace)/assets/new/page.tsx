import Link from 'next/link';
import { requireActor } from '@/modules/auth';
import { hasGrant, identity, referenceData } from '@/modules/assets';
import { PageHead } from '@/components/fields';
import { AssetIdentityForm } from '@/components/asset-forms';
import { sharePointRegistrationEnabled } from '@/modules/data-provider';

export const metadata = { title: 'Register asset' };

export default async function NewAsset() {
  const actor = await requireActor();
  const [{grants},reference] = await Promise.all([identity(actor),referenceData(actor)]);
  const allowed = (!actor.tenant || sharePointRegistrationEnabled()) && ['accounting','technical'].some((role) => hasGrant(grants,role));
  return <><PageHead title="Register asset" description="Create the shared equipment record. Add financial or technical information after registration.">
    <Link href="/assets" className="btn">Back to registry</Link></PageHead>
    {!allowed ? <p className="notice error">Asset registration requires Accounting or Technical Support access.</p>
      : !reference.departments.some((item) => item.active) || !reference.categories.some((item) => item.active)
        ? <p className="notice">An administrator must create an active department and asset category before registration.</p>
        : <section className="card pad"><AssetIdentityForm reference={reference}/></section>}
  </>;
}
