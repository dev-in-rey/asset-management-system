import { requireActor } from '@/features/auth/controller/require-actor';
import { hasGrant } from '@/features/auth/model/grants';
import { identity } from '@/features/auth/model/access';
import { referenceData } from '@/features/assets/model/assets';
import { listUsers } from '../model/users';
import { settings } from '../model/settings';
import { AdminView } from '../view/admin-page-view';

export default async function Admin({ searchParams }: { searchParams: Promise<{ tab?:string }> }) {
  const actor = await requireActor();
  const { user,grants } = await identity(actor);
  const query = await searchParams;
  const selected = settings.find((setting) => setting[0]===query.tab);
  if (!hasGrant(grants,'admin')) return <p className="notice error">Administration requires an administrator account.</p>;
  const reference = await referenceData(actor,true);
  const users = selected ? [] : await listUsers(actor);
  return <AdminView user={user} selected={selected} reference={reference} users={users}/>;
}
