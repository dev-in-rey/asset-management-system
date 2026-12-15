import 'server-only';
import { identity } from '@/features/auth/model/access';
import { hasGrant, type Grant } from '@/features/auth/model/grants';
import type { Actor } from '@/features/auth/model/session';
import type { AuditRecord } from '@/features/assets/model/types';
import { DomainError } from '@/shared/server/errors';
import { bounded } from '@/shared/server/sharepoint/list-queries';

export type AdminUser = { id: string; name: string; email: string; active: boolean; grants: Grant[] };

export async function requireAdmin(actor: Actor) {
  const {user,grants} = await identity(actor);
  if (!user || !hasGrant(grants,'admin')) throw new DomainError('Administrator access is required.',403);
  return {user,grants};
}

export async function listUsers(actor: Actor): Promise<AdminUser[]> {
  await requireAdmin(actor);
  const [users,access] = await Promise.all([bounded('Users',undefined,1500),bounded('AccessGrants',undefined,4500)]);
  return users.map(({fields})=>({
    id:String(fields.UserGuid),name:String(fields.DisplayName),email:String(fields.Email),active:fields.Active===true,
    grants:access.filter((entry)=>entry.fields.Active && entry.fields.UserGuid===fields.UserGuid)
      .map(({fields:grant})=>({role_id:String(grant.Role),department_id:typeof grant.DepartmentGuid==='string' ? grant.DepartmentGuid : null})),
  })).sort((a,b)=>a.name.localeCompare(b.name)).slice(0,250);
}

export async function listAuditEvents(actor: Actor): Promise<AuditRecord[]> {
  const {grants} = await requireAdmin(actor);
  const {sharePointList} = await import('@/shared/server/sharepoint/client');
  const {graph,id,fields} = sharePointList('AuditEvents');
  const core = await graph.recent(id,fields);
  const finance = hasGrant(grants,'accounting') || hasGrant(grants,'financial_read') ? sharePointList('FinanceAuditEvents') : null;
  const financial = finance ? (await finance.graph.recent(finance.id,finance.fields)).value.filter(({fields})=>
    hasGrant(grants,'accounting',String(fields.DepartmentGuid)) || hasGrant(grants,'financial_read',String(fields.DepartmentGuid))) : [];
  const text = (value: unknown) => typeof value==='string' ? value : null;
  return [...core.value,...financial].sort((a,b)=>String(b.fields.OccurredAt).localeCompare(String(a.fields.OccurredAt))).slice(0,100)
    .map(({fields:r})=>({id:String(r.EventGuid),action:String(r.Action),domain:String(r.Domain),occurred_at:String(r.OccurredAt),
      actor_roles:JSON.parse(String(r.ActorRoles || '[]')) as string[],actor_name:null,actor_id:text(r.ActorGuid),
      request_id:text(r.RequestId),target_id:text(r.TargetGuid),previous:JSON.parse(String(r.BeforeValues || 'null')),
      updated:JSON.parse(String(r.AfterValues || 'null'))}));
}
