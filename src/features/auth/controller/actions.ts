'use server';

import { redirect } from 'next/navigation';
import { publicError } from '@/shared/server/errors';
import type { AuthState } from '../model/auth-form';
import { endSession, runAuthAction } from '../model/auth-workflow';

export async function authAction(action: string): Promise<AuthState> {
  const result = await runAuthAction(action).catch((error: unknown) => ({
    error: publicError(error, 'process authentication form').message,
  }));
  if ('destination' in result) redirect(result.destination);
  return result;
}

export async function signOut() {
  await endSession();
  redirect('/login');
}
