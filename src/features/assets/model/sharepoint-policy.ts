export type ScopedGrant = { role_id: string; department_id: string | null };
export const assetReaders = ['admin','accounting','technical','viewer'];

export function granted(grants: ScopedGrant[], roles: string[], dept?: string) {
  return grants.some((grant) => roles.includes(grant.role_id) &&
    (dept === undefined || grant.department_id === null || grant.department_id === dept));
}

export function canReadAsset(grants: ScopedGrant[], department: string | null, archived: boolean) {
  return Boolean(department && granted(grants,assetReaders,department) &&
    (!archived || granted(grants,['admin','accounting','technical'],department)));
}

export function canReadFinancialAsset(grants: ScopedGrant[], department: string, archived: boolean) {
  return canReadAsset(grants,department,archived) && granted(grants,['accounting','financial_read'],department);
}
