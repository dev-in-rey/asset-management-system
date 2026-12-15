import Link from 'next/link';
import { redirect } from 'next/navigation';
import { authAction } from '@/app/auth-actions';
import { configured, verifiedActor } from '@/modules/auth';
import { Field } from '@/components/fields';
import { SubmitForm } from '@/components/form';
import { dataProvider } from '@/modules/data-provider';

export const dynamic = 'force-dynamic';

export default async function Login({ searchParams }: { searchParams: Promise<{ invalid?: string }> }) {
  if (!configured()) redirect('/setup');
  if (await verifiedActor()) redirect('/');
  const { invalid } = await searchParams;
  if (dataProvider() === 'sharepoint') return <main className="login-shell">
    <h1>Sign in to ITAMS</h1><p className="muted">Use your organizational Microsoft account.</p>
    {invalid && <p className="notice error">Microsoft sign-in could not be verified. Sign in again.</p>}
    <section className="card pad"><SubmitForm action={authAction.bind(null, 'login')} label="Sign in with Microsoft"/></section>
  </main>;
  return <main className="login-shell"><h1>Sign in to ITAMS</h1><p className="muted">Use your invited work account.</p>
    {invalid && <p className="notice error">The link is expired or invalid. Request a new link.</p>}
    <section className="card pad"><SubmitForm action={authAction.bind(null, 'login')} label="Sign in">
      <div className="form-grid"><Field label="Work email" name="email" type="email" autoComplete="username" required wide/>
        <Field label="Password" name="password" type="password" autoComplete="current-password" required wide/></div>
    </SubmitForm><p className="mt-3"><Link href="/recover">Forgot password?</Link></p></section>
  </main>;
}
