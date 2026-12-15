import 'server-only';
import { cache } from 'react';
import { z } from 'zod';
import { one, bounded } from '@/shared/server/sharepoint/list-queries';
import { condition } from '@/shared/server/sharepoint/graph';
import { assetReaders } from '@/features/assets/model/sharepoint-policy';
import { type Actor } from './session';
import type { Grant } from './grants';

const grantRoles = [...assetReaders, 'financial_read', 'export'];

export function identity(actor: Actor) {
  return sharePointIdentity(actor.tenant,actor.subject);
}

export async function readSharePointIdentity(tenant: string, subject: string) {
  const candidate = (await one('Users','EntraIdentityKey',`${tenant}:${subject}`))?.fields;
  if (candidate?.Active !== true || typeof candidate.UserGuid !== 'string' || !z.uuid().safeParse(candidate.UserGuid).success) {
    return { user: undefined, grants: [] as Grant[] };
  }
  const user = { id:candidate.UserGuid, name:String(candidate.DisplayName), email:String(candidate.Email) };
  const entries = await bounded('AccessGrants',condition('UserGuid','eq',user.id),100);
  const grants: Grant[] = entries.flatMap(({fields}) => {
    if (fields.Active !== true || typeof fields.Role !== 'string' || !grantRoles.includes(fields.Role)) return [];
    if (fields.DepartmentGuid != null && typeof fields.DepartmentGuid !== 'string') return [];
    const scope = (typeof fields.DepartmentGuid === 'string' && fields.DepartmentGuid) || null;
    if (scope && (['admin','accounting','technical'].includes(fields.Role) || !z.uuid().safeParse(scope).success)) return [];
    return [{ role_id:fields.Role, department_id:scope }];
  });
  return { user, grants: grants.some((grant) => assetReaders.includes(grant.role_id)) ? grants : [] };
}

export const sharePointIdentity = cache(readSharePointIdentity);
