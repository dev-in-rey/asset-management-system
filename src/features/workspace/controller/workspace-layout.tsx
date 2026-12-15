import { requireActor } from '@/features/auth/controller/require-actor';
import { signOut } from '@/features/auth/controller/actions';
import { sharePointWorkspaceAccess } from '@/features/sharepoint-connection/model/connection';
import { redirect } from 'next/navigation';
import { WorkspaceView } from '../view/workspace-layout-view';

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  const sharePoint = await sharePointWorkspaceAccess(actor);
  if (sharePoint.state === 'unconfigured' || sharePoint.state === 'unavailable') redirect('/sharepoint/connect');
  if (sharePoint.state !== 'ready') return <main className="login-shell"><h1>Access pending</h1>
    <p className="muted">An ITAMS administrator must activate your account and assign a workspace role.</p>
    <form action={signOut} className="mt-3"><button className="btn">Sign out</button></form></main>;
  return <WorkspaceView name={sharePoint.user.name} email={sharePoint.user.email} grants={sharePoint.grants}>{children}</WorkspaceView>;
}
