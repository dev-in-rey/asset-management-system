import 'server-only';
import { publicError } from '@/shared/server/errors';
import { beginEntraSignIn, clearEntraSession } from '@/shared/server/sharepoint/entra';
import { configured } from './session';
import type { AuthState } from './auth-form';

export async function runAuthAction(action: string): Promise<AuthState | { destination: string }> {
  if (!configured()) return { error: 'Microsoft sign-in setup is incomplete. Contact your ITAMS administrator.' };
  if (action !== 'login') return { error: 'Manage your work account through Microsoft Entra ID.' };
  try { return { destination: await beginEntraSignIn() }; }
  catch (error) {
    publicError(error, 'start Microsoft sign-in');
    return { error: 'Unable to start Microsoft sign-in. Contact your ITAMS administrator.' };
  }
}

export const endSession = clearEntraSession;
