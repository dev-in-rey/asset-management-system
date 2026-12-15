import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requireActor } from '@/features/auth/controller/require-actor';
import { assetDetail, referenceData } from '@/features/assets/model/assets';
import { hasGrant } from '@/features/auth/model/grants';
import { sharePointWorkspaceAccess } from '@/features/sharepoint-connection/model/connection';
import { AssetDetailView } from '../view/detail-page-view';

export default async function AssetPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id },query,actor] = await Promise.all([params,searchParams,requireActor()]);
  if (!z.uuid().safeParse(id).success) notFound();
  const access = await sharePointWorkspaceAccess(actor);
  if (access.state !== 'ready') return null;
  const [detail,{ grants },reference] = await Promise.all([
    assetDetail(actor,id), access, referenceData(actor),
  ]);
  if (!detail) notFound();
  const { asset } = detail;
  const admin = hasGrant(grants,'admin',asset.department_id);
  const accounting = hasGrant(grants,'accounting',asset.department_id);
  const tech = hasGrant(grants,'technical',asset.department_id);
  const financeRead = accounting || hasGrant(grants,'financial_read',asset.department_id);
  const techRead = tech || admin || hasGrant(grants,'viewer',asset.department_id);
  const editable = !asset.archived_at;
  const tabs = [['overview','Overview'], ...(financeRead ? [['financial','Financial']] : []), ...(techRead ? [['technical','Technical']] : []),
    ['assignments','Assignment history'], ...(admin || tech ? [['maintenance','Maintenance']] : []), ['activity','Activity']];
  const tab = tabs.some(([key]) => key === query.tab) ? query.tab : 'overview';
  return <AssetDetailView id={id} detail={detail} reference={reference}
    admin={admin} accounting={accounting} tech={tech} editable={editable} tabs={tabs} tab={tab}/>;
}
