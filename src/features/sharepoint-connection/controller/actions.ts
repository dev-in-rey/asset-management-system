'use server';

import { verifiedActor } from '@/features/auth/model/session';
import { sharePointWorkspaceAccess, verifySharePointConnection } from '@/features/sharepoint-connection/model/connection';
import type { FormState } from '@/shared/ui/form';

export async function verifyConnection(): Promise<FormState> {
  const actor = await verifiedActor();
  if (!actor?.tenant) return {error:'Sign in with your Microsoft work account.'};
  const access = await sharePointWorkspaceAccess(actor);
  if (access.state !== 'ready' || !access.grants.some((grant) => grant.role_id === 'admin' && grant.department_id === null)) {
    return {error:'An ITAMS administrator is required to verify the SharePoint connection.'};
  }
  const result = await verifySharePointConnection();
  if (result.problems.length) return {error:result.problems.join(' ')};
  const coreAndFinance = "Configured Core and Finance resources are reachable.";
  return {message:result.sample.count
    ? `${result.displayName} passed its registry checks. ${result.sample.count} sampled rows have valid registry buckets. ${coreAndFinance}`
    : `${result.displayName} is reachable and the required registry columns passed. The list is empty. ${coreAndFinance}`};
}
