import { redirect } from 'next/navigation';
import { signOut } from '@/app/auth-actions';
import { configured, authClient } from '@/modules/auth';
import { Mfa } from '@/components/mfa';
import { dataProvider } from '@/modules/data-provider';

export const dynamic = 'force-dynamic';

export default async function MfaPage() {
  if (!configured()) redirect('/setup');
  if (dataProvider() === 'sharepoint') redirect('/login');
  const client = await authClient();
  const { data } = await client.auth.getClaims();
  if (!data?.claims) redirect('/login');
  if (data.claims.aal === 'aal2') redirect('/');
  const { data: factors } = await client.auth.mfa.listFactors();
  return <main className="login-shell"><h1>Verify your identity</h1><p className="muted">Multi-factor authentication is required.</p>
    <Mfa factors={(factors?.totp ?? []).map((factor) => ({ id: factor.id, name: factor.friendly_name ?? 'Authenticator' }))}/>
    <form action={signOut} className="mt-3"><button className="btn">Sign out</button></form>
  </main>;
}
