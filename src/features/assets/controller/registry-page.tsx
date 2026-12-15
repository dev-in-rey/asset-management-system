import { requireActor } from '@/features/auth/controller/require-actor';
import { assetPage } from '@/features/assets/model/assets';
import { hasGrant } from '@/features/auth/model/grants';
import { listReferenceFilters } from '@/features/assets/model/filters';
import { publicError } from '@/shared/server/errors';
import { sharePointRegistrationEnabled } from '@/shared/server/data-provider';
import { sharePointWorkspaceAccess } from '@/features/sharepoint-connection/model/connection';
import { sharePointRegistryOptions } from '@/features/assets/model/sharepoint-registry';
import { RegistryView } from '../view/registry-page-view';

export default async function Assets({ searchParams }: { searchParams: Promise<Record<string,string | string[] | undefined>> }) {
  const actor = await requireActor();
  const access = await sharePointWorkspaceAccess(actor);
  if (access.state !== 'ready') return null;
  const { grants } = access;
  if (!grants.length) return null;
  const params = await searchParams;
  const canFinance = (hasGrant(grants,'accounting') || hasGrant(grants,'financial_read'));
  const canTechnical = ['admin','technical','viewer'].some((role) => hasGrant(grants,role));
  const canRegister = sharePointRegistrationEnabled() && ['accounting','technical'].some((role) => hasGrant(grants,role));
  const { filters, error } = listReferenceFilters(params);
  const [page,references] = await Promise.all([
    assetPage(actor, filters).catch((error: unknown) => {
      const { message, status } = publicError(error, 'load asset registry');
      return { problem: message, status };
    }),
    sharePointRegistryOptions(actor),
  ]);
  const admin = hasGrant(grants,'admin');
  return <RegistryView filters={filters} error={error} page={page} references={references}
    canFinance={canFinance} canTechnical={canTechnical} canRegister={canRegister}
    canConnect={admin}/>;
}
