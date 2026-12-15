import Link from 'next/link';
import { AuditTable } from '@/features/admin/view/audit-table';
import { PageHead } from '@/shared/ui/fields';
import type { AuditRecord } from '@/features/assets/model/types';

export function AuditView({ rows }: { rows: AuditRecord[] }) {
  return <><PageHead title="Audit log" description="The most recent 100 events visible to your account.">
    <Link href="/admin" className="btn">Back to administration</Link></PageHead><AuditTable rows={rows}/></>;
}
