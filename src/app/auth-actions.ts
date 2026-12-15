'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { appOrigin, authClient, configured } from '@/modules/auth';
import { dataProvider } from '@/modules/data-provider';
import { beginEntraSignIn, clearEntraSession } from '@/modules/sharepoint/entra';

export type AuthState = { error?: string; message?: string; factor?: string; qr?: string; secret?: string };

export async function authAction(action: string, previous: AuthState, form: FormData): Promise<AuthState> {
  if (!configured()) redirect('/setup');
  if (dataProvider() === 'sharepoint') {
    if (action !== 'login') return { error: 'Manage your work account through Microsoft Entra ID.' };
    let destination: string;
    try { destination = await beginEntraSignIn(); }
    catch { return { error: 'Unable to start Microsoft sign-in. Contact your ITAMS administrator.' }; }
    redirect(destination);
  }
  const client = await authClient();
  const email = String(form.get('email') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  if (action === 'login') {
    if (!z.email().safeParse(email).success || !password) return { error: 'Enter your email and password.' };
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) return { error: 'Unable to sign in with these credentials.' };
    redirect('/mfa');
  }
  if (action === 'recover') {
    if (!z.email().safeParse(email).success) return { error: 'Enter a valid work email.' };
    await client.auth.resetPasswordForEmail(email, { redirectTo: `${appOrigin()}/auth/confirm` });
    return { message: 'If this address is registered, you will receive a password reset email.' };
  }
  if (action === 'password') {
    const { data } = await client.auth.getClaims();
    if (!data?.claims) return { error: 'Open a valid invitation or password reset link first.' };
    if (password.length < 12 || password.length > 128 || password !== form.get('confirmation')) {
      return { error: 'Enter matching passwords of 12 to 128 characters.' };
    }
    const { error } = await client.auth.updateUser({ password });
    if (error) return { error: 'Unable to set the password. Use a new invitation or reset link.' };
    redirect('/mfa');
  }
  if (action === 'enroll') {
    const { data: factors } = await client.auth.mfa.listFactors();
    if (!factors || factors.all.some((factor) => factor.status === 'verified')) return { error: 'An authenticator is already configured.' };
    for (const factor of factors.all) {
      if (factor.status === 'unverified') await client.auth.mfa.unenroll({ factorId: factor.id });
    }
    const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'ITAMS authenticator' });
    if (error || !data) return { error: 'Unable to enroll an authenticator. Try again.' };
    return { factor: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
  }
  if (action === 'verify') {
    const factorId = String(form.get('factor') ?? '');
    const code = String(form.get('code') ?? '').trim();
    if (!z.uuid().safeParse(factorId).success || !/^\d{6}$/.test(code)) {
      return { ...previous, error: 'Enter the six-digit authenticator code.' };
    }
    const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) return { ...previous, error: 'The code could not be verified. Try the current code from your authenticator.' };
    redirect('/');
  }
  return { error: 'This sign-in action is unavailable.' };
}

export async function signOut() {
  if (dataProvider() === 'sharepoint') {
    await clearEntraSession();
    redirect('/login');
  }
  if (configured()) {
    const client = await authClient();
    await client.auth.signOut({ scope: 'local' });
  }
  redirect('/login');
}
