import 'server-only';
import type postgres from 'postgres';
import { z } from 'zod';
import type { Actor } from './auth';
import { database, DomainError } from './database';
import { commands, listFilters, type AssetCommand } from './validation';
import { dataProvider, sharePointRegistrationEnabled } from './data-provider';
import { sharePointAssetDetail, sharePointAssetPage, sharePointIdentity, sharePointReferences } from './sharepoint/registry';
import { sharePointList } from './sharepoint/client';
import { registerSharePointAsset, RegistrationConflict, type RegistrationStore } from './sharepoint/registration';

export type Grant = { role_id: string; department_id: string | null };
export type Option = { id: string; code: string; name: string; active: boolean; department_id?: string;
  kind?: string; parent_id?: string; spec_fields?: Record<string, unknown> };
export type AssetRow = {
  id: string; name: string; code: string | null; serial: string | null; category: string; department: string;
  lifecycle: string; location: string | null; employee: string | null; operational_status: string | null;
  incomplete: boolean; maintenance: boolean; archived_at: string | null;
};
export type Filters = z.infer<typeof listFilters>;

export async function identity(actor: Actor) {
  if (actor.tenant) return sharePointIdentity(actor.tenant,actor.subject);
  return database(actor, async (sql) => {
    const [user] = await sql<{ id: string; name: string; email: string }[]>`
      select id,name,email from itams.users where id=itams.actor_id()`;
    const grants = await sql<Grant[]>`select * from itams.current_access()`;
    return { user, grants };
  });
}

export function hasGrant(grants: Grant[], role: string, department?: string) {
  return grants.some((grant) => grant.role_id === role
    && (department === undefined || grant.department_id === null || grant.department_id === department));
}

export function parseFilters(search: Record<string, string | string[] | undefined>) {
  const filters = listFilters.parse(Object.fromEntries(Object.entries(search).filter(([, value]) => typeof value === 'string' && value)));
  if (filters.cursor && dataProvider() !== 'sharepoint') z.uuid().parse(filters.cursor);
  return filters;
}

export function listReferenceFilters(params: Record<string, string | string[] | undefined>) {
  try {
    const filters = parseFilters(params);
    if (filters.acquiredFrom && filters.acquiredTo && filters.acquiredFrom > filters.acquiredTo) {
      return { filters: {}, error: 'The acquisition start date must be on or before the end date.' };
    }
    return { filters };
  } catch {
    return { filters: {}, error: 'The selected filters are invalid. Choose new filter values.' };
  }
}

export async function referenceData(actor: Actor, admin = false) {
  if (actor.tenant) return sharePointReferences(actor);
  return database(actor, async (sql) => ({
    departments: await sql<Option[]>`select * from itams.departments order by name`,
    categories: await sql<Option[]>`select * from itams.asset_categories order by name`,
    locations: await sql<Option[]>`select * from itams.locations order by name`,
    employees: await sql<Option[]>`select * from itams.employees order by name`,
    suppliers: admin
      ? await sql<Option[]>`select * from itams.admin_suppliers() order by name`
      : await sql<Option[]>`select * from itams.suppliers order by name`,
  }));
}

export async function assetList(sql: postgres.TransactionSql, filters: Filters, limit: number, exportOnly = false) {
  const term = filters.q ? '%' + filters.q.replace(/[\\%_]/g, '\\$&') + '%' : null;
  return sql<AssetRow[]>`
    select a.id,a.name,a.serial,a.lifecycle,a.archived_at,c.display_code as code,
      cat.name as category,d.name as department,l.name as location,e.name as employee,
      t.summary->>'operational_status' as operational_status,
      (h.health->>'incomplete')::boolean as incomplete,(h.health->>'maintenance')::boolean as maintenance
    from itams.assets a
    join itams.asset_categories cat on cat.id=a.category_id
    join itams.departments d on d.id=a.department_id
    left join itams.asset_codes c on c.asset_id=a.id and c.is_current
    left join itams.asset_assignments movement on movement.asset_id=a.id and movement.ended_at is null
    left join itams.locations l on l.id=movement.location_id
    left join itams.employees e on e.id=movement.employee_id
    left join itams.asset_financial_details f on f.asset_id=a.id
    cross join lateral (select itams.technical_summary(a.id) as summary) t
    cross join lateral (select itams.asset_health(a.id) as health) h
    where (${filters.archived === 'yes'} or a.archived_at is null)
      and (${!exportOnly} or itams.has_role(array['export'],a.department_id))
      and (${filters.category ?? null}::uuid is null or a.category_id=${filters.category ?? null}::uuid)
      and (${filters.department ?? null}::uuid is null or a.department_id=${filters.department ?? null}::uuid)
      and (${filters.location ?? null}::uuid is null or movement.location_id=${filters.location ?? null}::uuid)
      and (${filters.lifecycle ?? null}::text is null or a.lifecycle=${filters.lifecycle ?? null})
      and (${filters.operational ?? null}::text is null or t.summary->>'operational_status'=${filters.operational ?? null})
      and case ${filters.attention ?? null}::text
        when 'available' then a.lifecycle='inventory' and not (h.health->>'unavailable')::boolean
        when 'maintenance' then (h.health->>'maintenance')::boolean
        when 'incomplete' then (h.health->>'incomplete')::boolean else true end
      and (${filters.acquiredFrom ?? null}::date is null or f.acquisition_date>=${filters.acquiredFrom ?? null}::date)
      and (${filters.acquiredTo ?? null}::date is null or f.acquisition_date<=${filters.acquiredTo ?? null}::date)
      and (${term}::text is null or a.name ilike ${term} or a.serial ilike ${term} or e.name ilike ${term}
        or e.code ilike ${term} or d.name ilike ${term} or l.name ilike ${term}
        or exists(select from itams.asset_codes alias where alias.asset_id=a.id and alias.display_code ilike ${term}))
      and (${filters.cursor ?? null}::uuid is null or a.id>${filters.cursor ?? null}::uuid)
    order by a.id limit ${limit}`;
}

export async function assets(actor: Actor, filters: Filters) {
  return database(actor, (sql) => assetList(sql, filters, 26));
}

export async function assetPage(actor: Actor, filters: Filters) {
  if (actor.tenant) return sharePointAssetPage(actor,filters);
  const rows = await assets(actor,filters);
  return {rows: rows.slice(0,25), nextCursor: rows.length > 25 ? rows[24].id : null};
}

type DetailFields = Record<string, string | number | boolean | null>;
export type DetailAsset = DetailFields & {
  id: string; name: string; version: number; department_id: string; category_id: string; lifecycle: string;
  archived_at: string | null; code: string | null; department: string; category: string; canonical_id: string | null;
};
export type DomainRecord = { version: number } & Record<string, unknown>;
export type HistoryRecord = DetailFields & { id: string };
export type AuditRecord = {
  id: string; action: string; domain: string; occurred_at: string; actor_roles: string[];
  actor_name: string | null; actor_id: string | null; request_id: string | null; target_id: string | null;
  previous: unknown; updated: unknown;
};

export async function assetDetail(actor: Actor, id: string) {
  if (actor.tenant) return sharePointAssetDetail(actor,id);
  return database(actor, async (sql) => {
    const [asset] = await sql<DetailAsset[]>`
      select a.*,d.name as department,cat.name as category,c.display_code as code
      from itams.assets a join itams.departments d on d.id=a.department_id
      join itams.asset_categories cat on cat.id=a.category_id
      left join itams.asset_codes c on c.asset_id=a.id and c.is_current where a.id=${id}`;
    if (!asset) return null;
    const [financial] = await sql<DomainRecord[]>`select * from itams.asset_financial_details where asset_id=${id}`;
    const [technical] = await sql<DomainRecord[]>`select * from itams.asset_technical_details where asset_id=${id}`;
    const [summary] = await sql<{ fields: Record<string, string> | null }[]>`select itams.technical_summary(${id}) as fields`;
    const balances = await sql<HistoryRecord[]>`
      select distinct on (as_of) * from itams.financial_balances where asset_id=${id} order by as_of desc,revision desc`;
    const assignments = await sql<HistoryRecord[]>`
      select a.*,d.name department,e.name employee,l.name location from itams.asset_assignments a
      join itams.departments d on d.id=a.department_id left join itams.employees e on e.id=a.employee_id
      join itams.locations l on l.id=a.location_id where a.asset_id=${id} order by a.started_at desc`;
    const maintenance = await sql<HistoryRecord[]>`
      select * from itams.asset_maintenance_records where asset_id=${id} order by opened_on desc,id`;
    const audit = await auditRows(sql, id);
    const aliases = await sql<{ display_code: string }[]>`
      select display_code from itams.asset_codes where asset_id=${id} and not is_current order by issued_at desc`;
    const [disposal] = await sql<HistoryRecord[]>`
      select physical_on,method,evidence_reference from itams.asset_disposal_records where asset_id=${id}`;
    const [posting] = await sql<{ fields: Record<string,unknown> | null }[]>`select itams.financial_disposal(${id}) fields`;
    return { asset, financial, technical, summary: summary?.fields, balances, assignments, maintenance, audit, aliases,
      disposal, financialDisposal:posting?.fields };
  });
}

export async function auditRows(sql: postgres.TransactionSql, assetId?: string) {
  return sql<AuditRecord[]>`select a.*,u.name actor_name from itams.audit_logs a
    left join itams.users u on u.id=a.actor_id
    where (${assetId ?? null}::uuid is null or a.asset_id=${assetId ?? null}::uuid)
    order by a.occurred_at desc limit 100`;
}

export async function runCommand(actor: Actor, command: AssetCommand, input: unknown, commandKey?: string) {
  if (actor.tenant) {
    if (command !== 'register' || !sharePointRegistrationEnabled()) {
      throw new DomainError('This operation is unavailable in the SharePoint pilot.',503);
    }
    const account = await identity(actor);
    const roles = account.grants.filter((grant) => grant.department_id === null).map((grant) => grant.role_id);
    if (!account.user || !roles.some((role) => ['accounting','technical'].includes(role))) {
      throw new DomainError('Accounting or Technical Support access is required.',403);
    }
    const fields = commands.register.safeParse(input);
    const key = z.uuid().safeParse(commandKey);
    if (!fields.success || !key.success) throw new DomainError('Enter a valid equipment record and idempotency key.');
    const store: RegistrationStore = {
      get(name, column, value) {
        const {graph,id,fields} = sharePointList(name);
        return graph.one(id,fields,column,value);
      },
      insert(name, fields) {
        const {graph,id} = sharePointList(name);
        return graph.create(id,fields);
      },
      patch(name, item, fields) {
        const {graph,id} = sharePointList(name);
        return graph.update(id,item,fields);
      },
    };
    try { return await registerSharePointAsset(store,{id:account.user.id,roles},fields.data,key.data); }
    catch (error) {
      if (error instanceof RegistrationConflict) throw new DomainError(error.message,409);
      throw error;
    }
  }
  const parsed = commands[command].safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues.map((issue) =>
    `${issue.path.join('.').replaceAll('_', ' ')}: ${issue.message}`).join(' · '));
  const key = commandKey ? z.uuid().parse(commandKey) : null;
  return database(actor, async (sql) => {
    const [row] = await sql<{ result: { id: string } }[]>`
      select itams.asset_command(${command},${JSON.stringify(parsed.data)}::jsonb,${key}::uuid) result`;
    return row.result;
  });
}
