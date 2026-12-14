import { authAction } from '@/app/auth-actions';
import { Field } from '@/components/fields';
import { SubmitForm } from '@/components/form';

export default function Password() {
  return <main className="login-shell"><h1>Set your password</h1><p className="muted">Use at least 12 characters.</p>
    <div className="card pad"><SubmitForm action={authAction.bind(null,'password')} label="Save password">
      <div className="form-grid"><Field label="New password" name="password" type="password" autoComplete="new-password" minLength={12} required wide/>
        <Field label="Confirm password" name="confirmation" type="password" autoComplete="new-password" minLength={12} required wide/></div>
    </SubmitForm></div>
  </main>;
}
