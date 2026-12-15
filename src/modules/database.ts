import 'server-only';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import type { Actor } from './auth';
import { dataProvider } from './data-provider';
import { GraphError } from './sharepoint/graph';

let app: ReturnType<typeof postgres> | undefined;
let worker: ReturnType<typeof postgres> | undefined;

function connect(url: string | undefined) {
  if (!url) throw new Error('Database connection is missing');
  return postgres(url, { max: 1, prepare: false, idle_timeout: 20, connect_timeout: 8,
    ssl: new URL(url).searchParams.get('sslmode') === 'disable' ? false : 'verify-full' });
}

export async function database<T>(actor: Actor, operation: (sql: postgres.TransactionSql) => Promise<T>) {
  if (dataProvider() === 'sharepoint' || actor.tenant) throw new DomainError('This operation is unavailable in the SharePoint pilot.', 503);
  app ??= connect(process.env.DATABASE_URL);
  return app.begin(async (sql) => {
    await sql`select set_config('itams.subject', ${actor.subject}, true),
      set_config('itams.aal', ${actor.aal}, true), set_config('itams.request', ${randomUUID()}, true)`;
    return operation(sql);
  }) as Promise<T>;
}

export function workerDatabase() {
  if (dataProvider() === 'sharepoint') throw new DomainError('The PostgreSQL worker is disabled in SharePoint mode.', 503);
  worker ??= connect(process.env.IMPORT_WORKER_DATABASE_URL);
  return worker;
}

export class DomainError extends Error {
  constructor(message: string, public status = 422) { super(message); }
}

export function publicError(error: unknown) {
  if (error instanceof DomainError) return { message: error.message, status: error.status };
  if (error instanceof GraphError) {
    if (error.status === 412) return { message: 'This record changed. Reload and try again.', status: 409 };
    if ([429, 503].includes(error.status)) return { message: 'SharePoint is temporarily busy. Try again shortly.', status: 503 };
    console.error('SharePoint request failed', { status:error.status, requestId:error.requestId });
    return { message: 'SharePoint could not complete the request. Contact IT support if it persists.', status: 503 };
  }
  if (error instanceof postgres.PostgresError) {
    switch (error.code) {
      case '42501': return { message: 'You do not have access to this action or record.', status: 403 };
      case '40001': return { message: 'This record changed. Reload and try again.', status: 409 };
      case '23505': return { message: 'A record with this identifier already exists.', status: 409 };
      case '23503': return { message: 'A selected reference no longer exists.', status: 422 };
      case '22023': return { message: error.message, status: 422 };
      case '23502': case '23514': case '22P02': case '22007': case '22003':
        return { message: 'Check required fields, dates, and permitted values.', status: 422 };
    }
    console.error('Unexpected database error', { code: error.code });
  } else {
    console.error('Unexpected ITAMS request error', { type: error instanceof Error ? error.name : typeof error });
  }
  return { message: 'The request could not be completed. Try again or contact IT support.', status: 500 };
}
