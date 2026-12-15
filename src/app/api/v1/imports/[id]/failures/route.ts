import { z } from 'zod';
import { verifiedActor } from '@/modules/auth';
import { database } from '@/modules/database';
import { csv } from '@/modules/reports';

export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}) {
  const actor = await verifiedActor();
  if (!actor) return Response.json({error:'Authentication with MFA is required.'},{status:401});
  if (actor.tenant) return Response.json({error:'Import failure reports are unavailable in the SharePoint pilot.'},{status:503});
  const {id} = await params;
  if (!z.uuid().safeParse(id).success) return Response.json({error:'Import unavailable.'},{status:404});
  const result = await database(actor,async (sql) => {
    const [batch] = await sql`select id from itams.import_batches where id=${id}`;
    if (!batch) return null;
    const [access] = await sql<{ ok:boolean }[]>`select exists(select from itams.import_batches b where b.id=${id}
      and (itams.has_role(array[b.source]) or (itams.has_role(array['admin'])
        and (b.source='technical' or itams.has_role(array['financial_read']))))) ok`;
    if (!access.ok) return null;
    const rows = await sql`select row_number,normalized->>'code' code,classification,state,note,reason
      from itams.import_records where batch_id=${id} and (decision='review' or state in ('failed','deferred')) order by row_number`;
    await sql`select itams.import_command('failure_export',jsonb_build_object('id',${id}::text))`;
    return csv(['Row','Asset code','Classification','State','Issue','Resolution reason'],
      rows.map((row) => [row.row_number,row.code,row.classification,row.state,row.note,row.reason]));
  });
  if (result===null) return Response.json({error:'Import unavailable.'},{status:404});
  return new Response('\uFEFF'+result,{ headers:{'Content-Type':'text/csv; charset=utf-8',
    'Content-Disposition':'attachment; filename="itams-import-issues.csv"','Cache-Control':'private, no-store'} });
}
