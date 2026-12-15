'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { FormState } from '@/shared/ui/form';
import { requireActor } from '@/features/auth/controller/require-actor';
import { publicError } from '@/shared/server/errors';
import { importCommand, mapInput } from '@/features/imports/model/imports';

export async function saveImport(action:string,id:string,_state:FormState,form:FormData): Promise<FormState> {
  const actor = await requireActor();
  try {
    const payload: Record<string,unknown> = {id:z.uuid().parse(id)};
    if (action === 'map') {
      const source = z.enum(['accounting','technical']).parse(form.get('_source'));
      payload.mapping = mapInput(source,form);
      payload.sheet = z.string().trim().max(100).parse(form.get('sheet') ?? '') || null;
    } else if (action === 'inspect') {
      payload.sheet = z.string().trim().max(100).parse(form.get('sheet') ?? '') || null;
    } else if (action === 'resolve') {
      payload.record_id = z.uuid().parse(form.get('record_id'));
      payload.decision = z.enum(['apply','create','skip','defer']).parse(form.get('decision'));
      const target = String(form.get('asset_id') ?? '').trim();
      payload.asset_id = target ? z.uuid().parse(target) : null;
      payload.reason = z.string().trim().min(1).max(2000).parse(form.get('reason'));
    } else if (action === 'approve' || action === 'confirm') {
      payload.revision = z.coerce.number().int().nonnegative().parse(form.get('revision'));
    } else if (action!=='retry') return {error:'This import action is unavailable.'};
    await importCommand(actor,action,payload);
    revalidatePath('/imports');
    revalidatePath(`/imports/${id}`);
    return {message: action === 'inspect' || action === 'map' || action === 'confirm' || action === 'retry'
      ? 'Processing queued. Refresh this page to see progress.' : 'Changes saved.'};
  } catch (error) {
    if (error instanceof z.ZodError) return {error:'Check the record, decision, worksheet, and reason fields.'};
    return {error:publicError(error, 'save import').message};
  }
}
