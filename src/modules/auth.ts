import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { dataProvider, sharePointConfigured } from './data-provider';
import { entraSession } from './sharepoint/entra';

export type Actor = { subject: string; aal: 'aal2'; tenant?: string };

export function configured() {
  if (dataProvider() === 'sharepoint') return sharePointConfigured();
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY && process.env.DATABASE_URL);
}

export async function authClient() {
  if (dataProvider() === 'sharepoint') throw new Error('Supabase Auth is unavailable in SharePoint mode');
  const cookieStore = await cookies();
  return createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (items) => {
        try {
          items.forEach(({ name, value, options }) => cookieStore.set(name, value, {
            ...options, httpOnly: true, sameSite: 'lax', secure: process.env.ITAMS_APP_ORIGIN?.startsWith('https:'),
          }));
        } catch {
          // The proxy refreshes cookies before a server component reads them.
        }
      },
    },
  });
}

export function privilegedAuth() {
  if (dataProvider() === 'sharepoint') throw new Error('Supabase administration is unavailable in SharePoint mode');
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error('SUPABASE_SECRET_KEY is required for this operation');
  return createClient(process.env.SUPABASE_URL!, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function verifiedActor(): Promise<Actor | null> {
  if (!configured()) return null;
  if (dataProvider() === 'sharepoint') {
    const session = await entraSession();
    return session ? { ...session, aal: 'aal2' } : null;
  }
  const client = await authClient();
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims || data.claims.aal !== 'aal2' || !data.claims.sub) return null;
  return { subject: data.claims.sub, aal: 'aal2' };
}

export async function requireActor() {
  if (!configured()) redirect('/setup');
  const actor = await verifiedActor();
  if (actor) return actor;
  if (dataProvider() === 'sharepoint') redirect('/login');
  const client = await authClient();
  const { data } = await client.auth.getClaims();
  redirect(data?.claims ? '/mfa' : '/login');
}

export function appOrigin() {
  return new URL(process.env.ITAMS_APP_ORIGIN ?? 'http://localhost:3000').origin;
}
