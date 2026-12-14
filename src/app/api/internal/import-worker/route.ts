import { cronAuthorized, runImportWorker } from '@/modules/imports';

export const maxDuration = 240;
export async function GET(request: Request) {
  if (!cronAuthorized(request)) return Response.json({ error:'Unauthorized' },{ status:401 });
  try {
    return Response.json({ worked:await runImportWorker() },{ headers:{ 'Cache-Control':'private, no-store' } });
  } catch {
    return Response.json({ error:'Import worker unavailable.' },{ status:503 });
  }
}
