import { requireActor } from '@/features/auth/controller/require-actor';
import { identity } from '@/features/auth/model/access';
import { hasGrant } from '@/features/auth/model/grants';
import { dashboardData } from '@/features/workspace/model/dashboard';
import { sharePointRegistrationEnabled } from '@/shared/server/data-provider';
import { DashboardView } from '../view/dashboard-page-view';

export default async function Home() {
  const actor = await requireActor();
  const { grants } = await identity(actor);
  const financial = hasGrant(grants,'accounting') || hasGrant(grants,'financial_read');
  const technical = hasGrant(grants,'technical');
  const data = await dashboardData(actor,financial,technical);
  const reconciliation = ['admin','accounting','technical'].some((role) => hasGrant(grants,role));
  return <DashboardView data={data} financial={financial} technical={technical}
    register={sharePointRegistrationEnabled() && (hasGrant(grants,'accounting') || technical)} reconciliation={reconciliation}/>;
}
