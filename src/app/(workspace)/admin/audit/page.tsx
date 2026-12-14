import Link from 'next/link';
import { requireActor } from '@/modules/auth';
import { auditRows, hasGrant, identity } from '@/modules/assets';
import { database } from '@/modules/database';
import { AuditTable } from '@/components/audit-table';
import { PageHead } from '@/components/fields';

export const metadata = { title:'Audit log' };
export default async function Audit() {
  const actor = await requireActor();
  const {grants} = await identity(actor);
  if (!hasGrant(grants,'admin')) return <p className="notice error">The audit log requires administrator access.</p>;
  const rows = await database(actor,(sql) => auditRows(sql));
  return <><PageHead title="Audit log" description="The most recent 100 events visible to your account.">
    <Link href="/admin" className="btn">Back to administration</Link></PageHead><AuditTable rows={rows}/></>;
}
