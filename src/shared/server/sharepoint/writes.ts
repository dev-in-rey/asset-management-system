import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { DomainError } from '@/shared/server/errors';
import { one } from './list-queries';
import { sharePointList } from './client';
import type { Fields, ListItem } from './graph';

export const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function stableGuid(value: string) {
  const hex = digest(value);
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-5${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`;
}

export function insert(list: string, fields: Fields) {
  const {graph,id} = sharePointList(list);
  return graph.create(id,fields);
}

export function patch(list: string, item: ListItem, fields: Fields) {
  const {graph,id} = sharePointList(list);
  return graph.update(id,item,fields);
}

export async function ensure(list: string, key: string, value: string, fields: Fields) {
  const existing = await one(list,key,value);
  if (existing) return existing;
  try { return await insert(list,{...fields,[key]:value}); }
  catch (error) {
    const recovered = await one(list,key,value);
    if (recovered) return recovered;
    throw error;
  }
}

export async function requireWrites() {
  const control = await one('Operations','OperationKey','control:write-freeze');
  if (control?.fields.State !== 'complete') throw new DomainError('SharePoint writes are paused.',503);
}

export async function audit(event: {
  key?: string; actor: string; roles: string[]; action: string; domain: string; department?: string;
  asset?: string; target?: string; before?: unknown; after?: unknown; at?: string; operation?: string;
}) {
  const key = event.key ?? randomUUID();
  const at = event.at ?? new Date().toISOString();
  const bucket = String(parseInt(stableGuid(key).slice(-2),16)%32).padStart(2,'0');
  return ensure(event.domain === 'finance' ? 'FinanceAuditEvents' : 'AuditEvents','EventKey',key,{
    Title:event.action, EventGuid:stableGuid(key), ActorGuid:event.actor, ActorRoles:JSON.stringify(event.roles),
    Action:event.action, Domain:event.domain, OccurredAt:at, TimeBucket:at.slice(0,10)+':'+bucket,
    AssetGuid:event.asset ?? null, HistoryBucket:event.asset ? event.asset+':'+at.slice(0,7) : null,
    DepartmentGuid:event.department ?? null, TargetGuid:event.target ?? null, OperationGuid:event.operation ?? null,
    BeforeValues:event.before == null ? null : JSON.stringify(event.before),
    AfterValues:event.after == null ? null : JSON.stringify(event.after),
  });
}
