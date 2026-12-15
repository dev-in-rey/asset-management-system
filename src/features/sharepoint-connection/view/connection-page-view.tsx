import Link from 'next/link';
import { signOut } from '@/features/auth/controller/actions';
import { SubmitForm } from '@/shared/ui/form';
import { verifyConnection } from '../controller/actions';
import type { sharePointWorkspaceAccess } from '../model/connection';

export function ConnectionView({ state, admin }: { state: Awaited<ReturnType<typeof sharePointWorkspaceAccess>>['state']; admin: boolean }) {
  return <main className="login-shell">
    <h1>SharePoint connection</h1>
    <section className="card pad">
      {state === 'unconfigured' && <p className="notice" role="status">You’re signed in. Ask IT support to finish configuring the approved SharePoint lists.</p>}
      {state === 'unavailable' && <p className="notice error" role="alert">ITAMS could not check your access in SharePoint. Try again shortly or contact IT support.</p>}
      {state === 'pending' && <p className="notice" role="status">You’re signed in. An ITAMS administrator must activate your account and assign a workspace role.</p>}
      {admin && <>
        <h2>Verify SharePoint resources</h2>
        <p className="muted mt-2">Check the approved Core and Finance lists and libraries using the server’s SharePoint connection.</p>
        <SubmitForm action={verifyConnection} label="Verify connection"/>
      </>}
      {state === 'ready' && !admin && <p className="muted">An ITAMS administrator manages the approved SharePoint connection.</p>}
      <div className="actions mt-3">
        <Link className="btn" href={state === 'ready' ? '/assets' : '/sharepoint/connect'}>
          {state === 'ready' ? 'Open asset registry' : 'Try again'}
        </Link>
        <form action={signOut}><button className="btn">Sign out</button></form>
      </div>
    </section>
  </main>;
}
