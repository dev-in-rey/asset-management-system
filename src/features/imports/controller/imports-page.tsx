import { requireActor } from '@/features/auth/controller/require-actor';
import { hasGrant } from '@/features/auth/model/grants';
import { identity } from '@/features/auth/model/access';
import { listImports } from '@/features/imports/model/imports';
import { ImportsView } from '../view/imports-page-view';

export default async function Imports({ searchParams }: { searchParams:Promise<{queue?:string}> }) {
  const actor = await requireActor();
  const [{grants},{queue}] = await Promise.all([identity(actor),searchParams]);
  const sources = ['accounting','technical'].filter((source) => hasGrant(grants,source) || hasGrant(grants,'admin'));
  if (!sources.length) return <p className="notice error">Import access is limited to Accounting, Technical Support, and administrators.</p>;
  const issues = queue==='1';
  const batches = await listImports(actor,issues);
  return <ImportsView issues={issues} sources={sources} batches={batches}/>;
}
