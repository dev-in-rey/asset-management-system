'use client';

import { useActionState } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';

export type FormState = { error?: string; message?: string };
export type FormAction = (state: FormState, form: FormData) => Promise<FormState>;

export function SubmitForm({ action, children, label = 'Save', confirm, danger = false }:
  { action: FormAction; children?: ReactNode; label?: string; confirm?: string; danger?: boolean }) {
  const [state, submit, pending] = useActionState(action, {});
  return <form action={submit} onSubmit={confirm ? (event) => {
    if (!window.confirm(confirm)) event.preventDefault();
  } : undefined}>
    {children}
    <div className="form-footer">
      {state.error && <p role="alert" className="notice error">{state.error}</p>}
      {state.message && <p role="status" className="notice">{state.message}</p>}
      <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={pending}>{pending ? 'Working…' : label}</button>
    </div>
  </form>;
}

export function PrintButton() {
  return <button className="btn no-print" type="button" onClick={() => window.print()}>Print report</button>;
}

export function RefreshButton({ label }: { label: string }) {
  const router = useRouter();
  return <button className="btn" type="button" onClick={() => router.refresh()}>{label}</button>;
}
