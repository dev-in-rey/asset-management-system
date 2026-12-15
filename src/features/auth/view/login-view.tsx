import Link from 'next/link';
import { sampleWorkspace } from '@/shared/server/data-provider';
import { authAction } from '@/features/auth/controller/actions';
import { SubmitForm } from '@/shared/ui/form';

export function MicrosoftLogin({ invalid, cancelled, ready }: { invalid: boolean; cancelled: boolean; ready: boolean }) {
  return <main className="login-shell">
      <h1>Sign in to ITAMS</h1><p className="muted">Use your work Microsoft account to access the SharePoint asset registry.</p>
      <section className="card pad">
        {invalid && <p className="notice error" role="alert">Microsoft sign-in could not be verified. Sign in again.</p>}
        {cancelled && <p className="notice" role="status">Microsoft sign-in was cancelled or denied. Try again with your work account.</p>}
        {ready
          ? <SubmitForm action={authAction.bind(null, 'login')} label="Sign in with Microsoft"/>
          : <p className="notice" role="status">Microsoft sign-in setup is incomplete. Contact your ITAMS administrator.</p>}
        {sampleWorkspace() && <Link href="/setup/registry" className="mt-3 inline-block">Browse sample assets</Link>}
      </section>
    </main>;
}
