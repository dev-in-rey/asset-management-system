import { requireActor } from '@/features/auth/controller/require-actor';
import { hasGrant } from '@/features/auth/model/grants';
import { referenceData } from '@/features/assets/model/assets';
import { sharePointRegistrationEnabled } from '@/shared/server/data-provider';
import { sharePointWorkspaceAccess } from '@/features/sharepoint-connection/model/connection';
import { RegistrationView } from '../view/registration-page-view';

export default async function NewAsset() {
  const actor = await requireActor();
  const access = await sharePointWorkspaceAccess(actor);
  if (access.state !== 'ready') return null;
  const [{grants},reference] = await Promise.all([access,referenceData(actor)]);
  const allowed = sharePointRegistrationEnabled() && ['accounting','technical'].some((role) => hasGrant(grants,role));
  return <RegistrationView allowed={allowed} reference={reference}/>;
}
