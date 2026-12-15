import { redirect } from 'next/navigation';
import { verifiedActor } from '@/features/auth/model/session';
import { sharePointWorkspaceAccess } from '@/features/sharepoint-connection/model/connection';
import { ConnectionView } from '../view/connection-page-view';

export default async function SharePointConnection() {
  const actor = await verifiedActor();
  if (!actor?.tenant) redirect('/login');
  const access = await sharePointWorkspaceAccess(actor);
  const admin = access.state === 'ready' && access.grants.some((grant) => grant.role_id === 'admin' && grant.department_id === null);
  return <ConnectionView state={access.state} admin={admin}/>;
}
