export type Grant = { role_id: string; department_id: string | null };

export function hasGrant(grants: Grant[], role: string, department?: string) {
  return grants.some((grant) => grant.role_id === role
    && (department === undefined || grant.department_id === null || grant.department_id === department));
}
