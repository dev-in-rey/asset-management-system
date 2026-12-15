import { z } from 'zod';
import { verifiedActor } from '@/features/auth/model/session';
import { publicError } from '@/shared/server/errors';
import { exportImportFailures } from '../model/failure-export';

export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}) {
  try {
    const actor = await verifiedActor();
    if (!actor) return Response.json({error:'Authentication with MFA is required.'},{status:401});
    const {id} = await params;
    if (!z.uuid().safeParse(id).success) return Response.json({error:'Import unavailable.'},{status:404});
    const result = await exportImportFailures(actor, id);
    if (result===null) return Response.json({error:'Import unavailable.'},{status:404});
    return new Response('\uFEFF'+result,{ headers:{'Content-Type':'text/csv; charset=utf-8',
      'Content-Disposition':'attachment; filename="itams-import-issues.csv"','Cache-Control':'private, no-store'} });
  } catch (error) {
    const { message, status } = publicError(error, 'export import failures');
    return Response.json({ error: message }, { status, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
