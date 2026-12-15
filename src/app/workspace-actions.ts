'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { identity, hasGrant, runCommand } from '@/modules/assets';
import { appOrigin, privilegedAuth, requireActor } from '@/modules/auth';
import { database, DomainError, publicError } from '@/modules/database';
import { formPayload, isAssetCommand } from '@/modules/validation';
import type { FormState } from '@/components/form';

export async function assetAction(action: string, _state: FormState, input: FormData): Promise<FormState> {
  const actor = await requireActor();
  if (action === 'confirm_duplicate') {
    let target: string;
    try {
      const payload = z.object({id:z.uuid(),survivor:z.uuid(),version:z.coerce.number().int().positive(),
        reason:z.string().trim().min(1).max(4000)}).parse(formPayload(input));
      target = await database(actor,async (sql) => {
        const [row] = await sql<{ result:string }[]>`select itams.confirm_duplicate(
          ${payload.id},${payload.survivor},${payload.version},${payload.reason}) result`;
        return row.result;
      });
    } catch (error) {
      return { error:error instanceof z.ZodError ? 'Enter a valid survivor ID and resolution reason.' : publicError(error).message };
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
    return { error: error instanceof SyntaxError ? 'Enter valid JSON for specifications.' : publicError(error).message };
  }
  revalidatePath('/');
  revalidatePath('/assets');
  revalidatePath(`/assets/${assetId}`);
  if (action === 'register') redirect(`/assets/${assetId}`);
  return { message: 'Changes saved.' };
}

const referenceActions = ['department','category','employee','supplier','location'] as const;
const roleActions = ['grant','revoke','activate'] as const;
const roleKeys = ['admin','accounting','technical','viewer','financial_read','export'] as const;
const text = z.string().trim().min(1).max(160);
const master = z.object({
  id: z.uuid().nullish(), name: text, code: text, active: z.boolean().default(false),
  kind: z.enum(['building','floor','room']).nullish(), parent_id: z.uuid().nullish(),
  department_id: z.uuid().nullish(), spec_fields: z.record(z.string(), z.string()).optional(),
});
const role = z.object({ id: z.uuid(), role_id: z.enum(roleKeys),
  department_id: z.union([z.uuid(),z.literal('organization').transform(() => null)]).nullish() });
const activation = z.object({ id: z.uuid(), active: z.boolean().default(false) });
const invitation = z.object({ name: text, email: z.email().transform((email) => email.toLowerCase()) });

export async function adminAction(action: string, _state: FormState, input: FormData): Promise<FormState> {
  const actor = await requireActor();
  if (actor.tenant) return {error:'Application administration is unavailable in the SharePoint pilot.'};
  const session = await identity(actor);
  if (!hasGrant(session.grants, 'admin')) return { error: 'Administrator access is required.' };
  try {
    const values = formPayload(input);
    let payload;
    if (action === 'invite') {
      const profile = invitation.parse(values);
      const allowedDomain = process.env.ITAMS_EMAIL_DOMAIN?.trim().toLowerCase();
      if (!allowedDomain || profile.email.split('@')[1] !== allowedDomain) {
        throw new DomainError('Enter an email in the configured organizational domain.');
      }
      const client = privilegedAuth();
      const invited = await client.auth.admin.inviteUserByEmail(profile.email, { redirectTo: `${appOrigin()}/auth/confirm` });
      if (invited.error || !invited.data.user) throw new DomainError('The invitation could not be sent. Check the email and Auth configuration.');
      payload = { ...profile, subject: invited.data.user.id };
    } else if (referenceActions.some((item) => item === action)) payload = master.parse(values);
    else if (roleActions.some((item) => item === action)) {
      if (action==='grant' && !values.department_id) throw new DomainError('Choose an explicit access scope.');
      payload = action === 'activate' ? activation.parse(values) : role.parse(values);
    }
    else throw new DomainError('This settings action is unavailable.');
    await database(actor, async (sql) => {
      await sql`select itams.admin_command(${action},${JSON.stringify(payload)}::jsonb)`;
    });
    revalidatePath('/admin');
    return { message: action === 'invite' ? 'Invitation sent. Assign the user a role below.' : 'Changes saved.' };
  } catch (error) {
    if (error instanceof z.ZodError) {
      return { error: error.issues.map((issue) => `${issue.path.join(' ')}: ${issue.message}`).join(' · ') };
    }
    return { error: error instanceof SyntaxError ? 'Enter valid JSON for specification fields.' : publicError(error).message };
  }
}
