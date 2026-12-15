import { requireActor } from '@/modules/auth';
import { identity } from '@/modules/assets';
import { Shell } from '@/components/shell';
import { signOut } from '@/app/auth-actions';
import { sharePointRegistrationEnabled } from '@/modules/data-provider';

export const dynamic = 'force-dynamic';

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  const { user, grants } = await identity(actor);
  if (!user || !grants.length) return <main className="login-shell"><h1>Access pending</h1>
    <p className="muted">An ITAMS administrator must activate your account and assign a workspace role.</p>
    <form action={signOut} className="mt-3"><button className="btn">Sign out</button></form></main>;
  return <Shell name={user.name} email={user.email} grants={grants} registryOnly={Boolean(actor.tenant)}>
    {actor.tenant && <p className="notice">{sharePointRegistrationEnabled()
      ? 'SharePoint pilot. Registration and asset browsing are available.'
      : 'SharePoint pilot. Asset records are read-only.'}</p>}
    {children}
  </Shell>;
}
