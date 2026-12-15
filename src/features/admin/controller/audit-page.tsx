import { requireActor } from '@/features/auth/controller/require-actor';
import { hasGrant } from '@/features/auth/model/grants';
import { identity } from '@/features/auth/model/access';
import { listAuditEvents } from '../model/users';
import { AuditView } from '../view/audit-page-view';

export default async function Audit() {
  const actor = await requireActor();
  const {grants} = await identity(actor);
  if (!hasGrant(grants,'admin')) return <p className="notice error">The audit log requires administrator access.</p>;
  const rows = await listAuditEvents(actor);
  return <AuditView rows={rows}/>;
}
