'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { confirmDuplicate, runCommand } from '@/features/assets/model/assets';
import { requireActor } from '@/features/auth/controller/require-actor';
import { publicError } from '@/shared/server/errors';
import { formPayload, isAssetCommand } from '@/features/assets/model/validation';
import type { FormState } from '@/shared/ui/form';

export async function assetAction(action: string, _state: FormState, input: FormData): Promise<FormState> {
  const actor = await requireActor();
  if (action === 'confirm_duplicate') {
    let target: string;
    try {
      const payload = z.object({id:z.uuid(),survivor:z.uuid(),version:z.coerce.number().int().positive(),
        reason:z.string().trim().min(1).max(4000)}).parse(formPayload(input));
      target = await confirmDuplicate(actor,payload,String(input.get('_key') ?? ''));
    } catch (error) {
      return { error:error instanceof z.ZodError ? 'Enter a valid survivor ID and resolution reason.' : publicError(error, 'resolve duplicate asset').message };
    }
    revalidatePath('/assets');
    redirect(`/assets/${target}`);
  }
  if (!isAssetCommand(action)) return { error: 'This action is unavailable.' };
  let assetId: string;
  try {
    const key = input.get('_key');
    const result = await runCommand(actor, action, formPayload(input), typeof key === 'string' ? key : undefined);
    assetId = result.id;
  } catch (error) {
    return { error: error instanceof z.ZodError ? error.issues.map((issue)=>issue.message).join(' ') : error instanceof SyntaxError ? 'Enter valid JSON for specifications.' : publicError(error, 'save asset').message };
  }
  revalidatePath('/');
  revalidatePath('/assets');
  revalidatePath(`/assets/${assetId}`);
  if (action === 'register') redirect(`/assets/${assetId}`);
  return { message: 'Changes saved.' };
}
