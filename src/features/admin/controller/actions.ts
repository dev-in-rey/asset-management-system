'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { hasGrant } from '@/features/auth/model/grants';
import { identity } from '@/features/auth/model/access';
import { requireActor } from '@/features/auth/controller/require-actor';
import { publicError } from '@/shared/server/errors';
import { formPayload } from '@/features/assets/model/validation';
import type { FormState } from '@/shared/ui/form';

import { saveSettings } from '../model/settings-command';

export async function adminAction(action: string, _state: FormState, input: FormData): Promise<FormState> {
  const actor = await requireActor();
  try {
    const session = await identity(actor);
    if (!hasGrant(session.grants, 'admin')) return { error: 'Administrator access is required.' };
    await saveSettings(actor, action, formPayload(input));
    revalidatePath('/admin');
    return { message: action === 'invite' ? 'Microsoft account added. Assign the user a role below.' : 'Changes saved.' };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return { error: error.issues.map((issue) => `${issue.path.join(' ')}: ${issue.message}`).join(' · ') };
    }
    return { error: error instanceof SyntaxError ? 'Enter valid JSON for specification fields.' : publicError(error, 'save administration settings').message };
  }
}
