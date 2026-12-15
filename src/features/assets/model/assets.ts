import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Actor } from '@/features/auth/model/session';
import { identity } from '@/features/auth/model/access';
import { DomainError } from '@/shared/server/errors';
import { sharePointRegistrationEnabled } from '@/shared/server/data-provider';
import { one } from '@/shared/server/sharepoint/list-queries';
import { insert, patch } from '@/shared/server/sharepoint/writes';
import { commands, type AssetCommand } from './validation';
import { registerSharePointAsset, RegistrationConflict } from './sharepoint-registration';
import { sharePointAssetDetail, sharePointAssetPage, sharePointReferences } from './sharepoint-registry';
import { changeAsset } from './sharepoint-commands';

export const referenceData = sharePointReferences;
export const assetPage = sharePointAssetPage;
export const assetDetail = sharePointAssetDetail;

async function registerAsset(account: {id:string;roles:string[]},input: unknown,key: string,legacyReason?: string) {
  if (!sharePointRegistrationEnabled()) throw new DomainError('Asset registration is paused.',503);
  const schema = legacyReason ? commands.register.extend({code:z.string().trim().min(1).max(250).nullable()}) : commands.register;
  const parsed = schema.parse(input);
  try { return await registerSharePointAsset({get:one,insert,patch},account,parsed,z.uuid().parse(key),legacyReason); }
  catch (error) {
    if (error instanceof RegistrationConflict) throw new DomainError(error.message,409);
    throw error;
  }
}

export async function registerFromImport(actor: Actor, input: unknown, key: string, reason: string) {
  const session = await identity(actor);
  if (!session.user) throw new DomainError('Workspace access is unavailable.',403);
  const roles = session.grants.filter((grant)=>grant.department_id===null).map((grant)=>grant.role_id);
  return registerAsset({id:session.user.id,roles},input,key,z.string().trim().min(1).max(2000).parse(reason));
}

export async function runCommand(actor: Actor, command: AssetCommand, input: unknown, commandKey?: string) {
  const session = await identity(actor);
  const roles = session.grants.filter((grant) => grant.department_id === null).map((grant) => grant.role_id);
  if (!session.user || !roles.length) throw new DomainError('Workspace access is unavailable.',403);
  if (command === 'register') return registerAsset({id:session.user.id,roles},input,String(commandKey ?? ''));
  const parsed = commands[command].parse(input) as Record<string, unknown> & { id: string };
  return changeAsset(session.user.id,roles,command,parsed,commandKey ? z.uuid().parse(commandKey) : randomUUID());
}

export async function confirmDuplicate(actor: Actor, payload: { id: string; survivor: string; version: number; reason: string }, key: string) {
  const session = await identity(actor);
  const roles = session.grants.filter((grant) => grant.department_id === null).map((grant) => grant.role_id);
  if (!session.user) throw new DomainError('Workspace access is unavailable.',403);
  await changeAsset(session.user.id,roles,'duplicate',payload,z.uuid().parse(key));
  return payload.survivor;
}

