import { redirect } from 'next/navigation';
import { verifiedActor } from '@/features/auth/model/session';

export async function requireActor() {
  const actor = await verifiedActor();
  if (!actor) redirect('/login');
  return actor;
}
