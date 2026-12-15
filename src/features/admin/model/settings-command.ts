import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { readSharePointIdentity } from '@/features/auth/model/access';
import { hasGrant } from '@/features/auth/model/grants';
import type { Actor } from '@/features/auth/model/session';
import { DomainError } from '@/shared/server/errors';
import { one } from '@/shared/server/sharepoint/list-queries';
import { normalizeCode } from '@/shared/server/sharepoint/codec';
import { audit, ensure, insert, patch, requireWrites, stableGuid } from '@/shared/server/sharepoint/writes';
import { requireAdmin } from './users';

const references = {
  department:['Departments','DepartmentGuid'],category:['EquipmentCategories','CategoryGuid'],
  employee:['Employees','EmployeeGuid'],supplier:['Suppliers','SupplierGuid'],location:['Locations','LocationGuid'],
} as const;
const roleKeys = ['admin','accounting','technical','viewer','financial_read','export'] as const;
const text = z.string().trim().min(1).max(160);
const master = z.object({
  id:z.uuid().nullish(),name:text,code:text,active:z.boolean(),kind:z.enum(['building','floor','room']).nullish(),
  parent_id:z.uuid().nullish(),department_id:z.uuid().nullish(),spec_fields:z.record(z.string(),z.string()).optional(),
});

export async function saveSettings(actor: Actor, action: string, values: Record<string, unknown>) {
  const {user,grants} = await requireAdmin(actor);
  await requireWrites();
  const record = (target:string, after:unknown, before?:unknown)=>audit({
    actor:user.id,roles:grants.map((grant)=>grant.role_id),action:'admin.'+action,domain:'admin',target,after,before,
  });
  if (action==='invite') {
    const profile = z.object({name:text,email:z.email(),object_id:z.uuid()}).parse(values);
    const identity = `${actor.tenant}:${profile.object_id.toLowerCase()}`;
    if (await one('Users','EntraIdentityKey',identity)) throw new DomainError('This Microsoft account already exists.',409);
    const id = randomUUID();
    await insert('Users',{Title:profile.name,UserGuid:id,EntraIdentityKey:identity,DisplayName:profile.name,
      Email:profile.email.toLowerCase(),Active:true});
    await record(id,{name:profile.name});
    return;
  }
  if (Object.hasOwn(references,action)) {
    const [list,pk] = references[action as keyof typeof references];
    const data = master.parse({...values,active:values.active ?? false});
    const id = data.id ?? randomUUID();
    const fields: Record<string,unknown> = {Title:data.name,Name:data.name,Code:normalizeCode(data.code),Active:data.active};
    if (action==='category') fields.SpecificationSchema = JSON.stringify(data.spec_fields ?? {});
    if (action==='employee') {
      if (!data.department_id || !(await one('Departments','DepartmentGuid',data.department_id))?.fields.Active) {
        throw new DomainError('Select an active department.');
      }
      fields.DepartmentGuid = data.department_id;
    }
    if (action==='location') {
      const parent = data.parent_id ? await one('Locations','LocationGuid',data.parent_id) : null;
      if (!data.kind || (data.kind==='building' && data.parent_id) ||
          (data.kind==='floor' && (parent?.fields.Kind!=='building' || parent.fields.Active!==true)) ||
          (data.kind==='room' && (parent?.fields.Kind!=='floor' || parent.fields.Active!==true)) ||
          data.parent_id===id) throw new DomainError('Select a valid location type and parent.');
      fields.Kind = data.kind;
      fields.ParentGuid = data.parent_id ?? null;
    }
    const current = data.id ? await one(list,pk,id) : null;
    if (data.id && !current) throw new DomainError('The reference no longer exists.',404);
    if (current && action==='location' && current.fields.Kind!==data.kind) throw new DomainError('Location type is permanent.');
    if (current) await patch(list,current,fields);
    else await insert(list,{...fields,[pk]:id});
    await record(id,{name:data.name,code:data.code,active:data.active});
    return;
  }
  const key = 'control:access-administration';
  const mutex = await ensure('Operations','OperationKey',key,{Title:key,OperationGuid:stableGuid(key),Kind:'control',State:'complete'});
  if (mutex.fields.LeaseOwner && Date.parse(String(mutex.fields.LeaseUntil))>Date.now()) {
    throw new DomainError('Another administrator is changing access. Try again shortly.',409);
  }
  const lease = randomUUID();
  await patch('Operations',mutex,{LeaseOwner:lease,LeaseUntil:new Date(Date.now()+120_000).toISOString()});
  try {
    const live = await readSharePointIdentity(actor.tenant,actor.subject);
    if (live.user?.id!==user.id || !hasGrant(live.grants,'admin')) throw new DomainError('Administrator access is required.',403);
    const target = z.uuid().parse(values.id);
    if (target===user.id) throw new DomainError('A second administrator must change your access.',403);
    const account = await one('Users','UserGuid',target);
    if (!account) throw new DomainError('User is unavailable.',404);
    if (action==='activate') {
      const active = z.boolean().parse(values.active ?? false);
      await patch('Users',account,{Active:active});
      await record(target,{active},{active:account.fields.Active});
      return;
    }
    if (action!=='grant' && action!=='revoke') throw new DomainError('Unknown administration action.');
    const role = z.enum(roleKeys).parse(values.role_id);
    const department = values.department_id==='organization' || (action==='revoke' && !values.department_id)
      ? null : z.uuid().parse(values.department_id);
    if (department && (['admin','accounting','technical'].includes(role) ||
      !(await one('Departments','DepartmentGuid',department))?.fields.Active)) {
      throw new DomainError('Choose a valid scope for this role.');
    }
    const grantKey = `${target}:${role}:${department ?? 'global'}`;
    const existing = await one('AccessGrants','GrantKey',grantKey);
    if (existing) await patch('AccessGrants',existing,{Active:action==='grant',GrantedByGuid:user.id,GrantedAt:new Date().toISOString()});
    else if (action==='grant') await ensure('AccessGrants','GrantKey',grantKey,{Title:grantKey,UserGuid:target,Role:role,DepartmentGuid:department,
      Active:true,GrantedByGuid:user.id,GrantedAt:new Date().toISOString()});
    await record(target,{role,department,active:action==='grant'});
  } finally {
    const lock = await one('Operations','OperationKey',key);
    if (lock?.fields.LeaseOwner===lease) await patch('Operations',lock,{LeaseOwner:null,LeaseUntil:null});
  }
}
