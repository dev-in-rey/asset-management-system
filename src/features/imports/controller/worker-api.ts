import { cronAuthorized } from '@/features/imports/model/imports';
import { runImportWorker } from '@/features/imports/model/worker';
import { publicError } from '@/shared/server/errors';

export async function GET(request: Request) {
  if (!cronAuthorized(request)) return Response.json({ error:'Unauthorized' },{ status:401 });
  try {
    return Response.json({ worked:await runImportWorker() },{ headers:{ 'Cache-Control':'private, no-store' } });
  } catch (error) {
    publicError(error, 'process import jobs');
    return Response.json({ error:'Import worker unavailable.' },{ status:503 });
  }
}
