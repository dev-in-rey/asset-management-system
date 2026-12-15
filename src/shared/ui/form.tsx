'use client';

import { startTransition, useActionState, useEffect, useRef } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useRouter } from 'next/navigation';

export type FormState = { error?: string; message?: string };
export type FormAction = (state: FormState, form: FormData) => Promise<FormState>;

export function SubmitForm({ action, children, label = 'Save', confirm, danger = false }:
  { action: FormAction; children?: ReactNode; label?: string; confirm?: string; danger?: boolean }) {
  const [state, submit, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.error) {
      formRef.current?.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach((input) => {
        input.value = '';
      });
    } else if (state.message) {
      formRef.current?.reset();
    }
  }, [state]);

  function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || (confirm && !window.confirm(confirm))) return;
    const data = new FormData(event.currentTarget);
    startTransition(() => submit(data));
  }

  return <form ref={formRef} action={submit} onSubmit={submitForm}>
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
