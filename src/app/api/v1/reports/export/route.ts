import { z } from 'zod';
import { verifiedActor } from '@/modules/auth';
import { assetList, parseFilters } from '@/modules/assets';
import { database, DomainError, publicError } from '@/modules/database';
import { csv, financeRows } from '@/modules/reports';

export async function GET(request: Request) {
  const actor = await verifiedActor();
  if (!actor) return Response.json({ error: 'Sign in with MFA to export records.' },{ status: 401 });
  try {
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const type = z.enum(['inventory','financial','history']).parse(params.type ?? 'inventory');
    const filters = parseFilters(params);
    const result = await database(actor,async (sql) => {
      const [access] = await sql<{ ok: boolean }[]>`select itams.has_any_role(array['export']) ok`;
      if (!access.ok) throw new DomainError('You do not have permission to export records.',403);
      if (type === 'financial') {
        const [finance] = await sql<{ ok: boolean }[]>`select itams.has_any_role(array['accounting','financial_read']) ok`;
        if (!finance.ok) throw new DomainError('Financial report access is required.',403);
        const rows = await financeRows(sql,filters,true);
        await sql`select itams.log_export(${type},${rows.length})`;
        return csv(['Currency','Balance date','Asset count','Opening balances','Acquisition cost','Accumulated depreciation','Net book value'],
          rows.map((row) => [row.currency,row.as_of === null ? '' : String(row.as_of).slice(0,10),
            row.asset_count,row.balance_count,row.purchase_cost,row.accumulated,row.net_value]));
      }
      if (type === 'history') {
        const id = z.uuid().parse(params.id);
        const [asset] = await sql<{ name: string; code: string | null }[]>`
          select a.name,c.display_code code from itams.assets a left join itams.asset_codes c on c.asset_id=a.id and c.is_current
          where a.id=${id} and itams.has_role(array['export'],a.department_id)`;
        if (!asset) throw new DomainError('Asset is unavailable for export.',404);
        const rows = await sql<{ event: string; at: string; department: string | null; location: string | null; person: string | null; until: string | null }[]>`
          select x.movement event,x.started_at::text as at,d.name department,l.name location,e.name person,x.ended_at::text until
          from itams.asset_assignments x join itams.departments d on d.id=x.department_id join itams.locations l on l.id=x.location_id
          left join itams.employees e on e.id=x.employee_id where x.asset_id=${id} and itams.has_role(array['export'],x.department_id)
          union all select action,occurred_at::text,null,null,null,null from itams.audit_logs
          where asset_id=${id} and domain in ('shared','technical','finance') and itams.has_role(array['export'],department_id)
          order by 2 desc limit 10000`;
        await sql`select itams.log_export(${type},${rows.length})`;
        return csv(['Asset code','Asset name','Event','Time','Department','Location','Employee','Until'],
          rows.map((row) => [asset.code,asset.name,row.event,row.at,row.department,row.location,row.person,row.until]));
      }
      const rows = await assetList(sql,{...filters,cursor:undefined},25001,true);
      if (rows.length > 25000) throw new DomainError('Narrow your filters to export 25,000 or fewer assets.');
      await sql`select itams.log_export(${type},${rows.length})`;
      return csv(['Asset code','Equipment','Serial number','Category','Department','Location','Employee','Lifecycle','Operational status'],
        rows.map((row) => [row.code,row.name,row.serial,row.category,row.department,row.location,row.employee,row.lifecycle,row.operational_status]));
    });
    return new Response('\uFEFF'+result,{ headers: { 'Content-Type':'text/csv; charset=utf-8',
      'Content-Disposition':`attachment; filename="itams-${type}.csv"`, 'Cache-Control':'private, no-store' } });
  } catch (error) {
    if (error instanceof z.ZodError) return Response.json({ error:'Invalid report selection.' },{ status:400 });
    const result = publicError(error);
    return Response.json({ error:result.message },{ status:result.status });
  }
}
