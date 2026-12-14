import Link from 'next/link';
import { authAction } from '@/app/auth-actions';
import { Field } from '@/components/fields';
import { SubmitForm } from '@/components/form';

export default function Recover() {
  return <main className="login-shell"><h1>Reset password</h1><div className="card pad">
    <SubmitForm action={authAction.bind(null,'recover')} label="Send reset link">
      <Field label="Work email" name="email" type="email" autoComplete="email" required/>
    </SubmitForm><Link href="/login" className="mt-3 inline-block">Back to sign in</Link>
  </div></main>;
}
