import 'server-only';
import type { Actor } from '@/features/auth/model/session';
import { identity } from '@/features/auth/model/access';
import { csv } from '@/shared/server/csv';
import { audit } from '@/shared/server/sharepoint/writes';
import { importDetail } from './imports';

export async function exportImportFailures(actor: Actor, id: string) {
  const detail = await importDetail(actor,id,0,true,true);
  const {user,grants} = await identity(actor);
  if (!detail || !user) return null;
  await audit({actor:user.id,roles:grants.map((grant)=>grant.role_id),domain:'imports',action:'import.failure_export',target:id});
  return csv(['Row','Asset code','Classification','State','Issue','Resolution reason'],
    detail.rows.map((row)=>[row.row_number,row.normalized.code,row.classification,row.state,row.note,row.reason]));
}
