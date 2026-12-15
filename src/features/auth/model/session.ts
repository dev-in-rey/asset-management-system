import 'server-only';
import { entraConfigured } from '@/shared/server/data-provider';
import { entraSession } from '@/shared/server/sharepoint/entra';

export type Actor = { subject: string; tenant: string };
export const configured = entraConfigured;

export async function verifiedActor(): Promise<Actor | null> {
  return configured() ? entraSession() : null;
}

export function appOrigin() {
  return new URL(process.env.ITAMS_APP_ORIGIN ?? 'http://localhost:3000').origin;
}
