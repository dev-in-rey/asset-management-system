import { z } from 'zod';
import { verifiedActor } from '@/features/auth/model/session';
import { parseFilters } from '@/features/assets/model/filters';
import { publicError } from '@/shared/server/errors';
import { exportReport } from '../model/export';

export async function GET(request: Request) {
  try {
    const actor = await verifiedActor();
    if (!actor) return Response.json({ error: 'Sign in with MFA to export records.' },{ status: 401 });
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const type = z.enum(['inventory','financial','history']).parse(params.type ?? 'inventory');
    const filters = parseFilters(params);
    const result = await exportReport(actor, type, filters, params.id);
    return new Response('\uFEFF'+result,{ headers: { 'Content-Type':'text/csv; charset=utf-8',
      'Content-Disposition':`attachment; filename="itams-${type}.csv"`, 'Cache-Control':'private, no-store' } });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error:'Invalid report selection.' },{ status:400 });
    const result = publicError(error, 'export report');
    return Response.json({ error:result.message },{ status:result.status });
  }
}
