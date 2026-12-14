create schema itams;
revoke all on schema itams from public;
create role itams_app nologin nobypassrls;
create role itams_worker nologin nobypassrls;
grant usage on schema itams to itams_app, itams_worker;

set search_path = itams, public;
create table users (
  id uuid primary key default gen_random_uuid(),
  auth_subject uuid not null unique,
  email text not null,
  name text not null check (btrim(name) <> ''),
  active boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index users_email on users(lower(email));
create table roles (id text primary key, name text not null);
insert into roles values
  ('admin','Administrator'), ('accounting','Accounting'), ('technical','Technical Support'),
  ('viewer','Viewer'), ('financial_read','Financial read'), ('export','Export');
create table departments (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (btrim(code) <> ''),
  name text not null check (btrim(name) <> ''),
  active boolean not null default true
);
create table user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users,
  role_id text not null references roles,
  department_id uuid references departments,
  granted_by uuid references users,
  granted_at timestamptz not null default now(),
  unique nulls not distinct (user_id, role_id, department_id),
  check (role_id not in ('admin','accounting','technical') or department_id is null)
);
create index user_roles_department on user_roles(department_id);
create table employees (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (btrim(code) <> ''),
  name text not null check (btrim(name) <> ''),
  department_id uuid not null references departments,
  active boolean not null default true
);
create index employees_department on employees(department_id);
create table locations (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (btrim(code) <> ''),
  name text not null check (btrim(name) <> ''),
  kind text not null check (kind in ('building','floor','room')),
  parent_id uuid references locations,
  active boolean not null default true,
  check ((kind = 'building') = (parent_id is null))
);
create table asset_categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (btrim(code) <> ''),
  name text not null check (btrim(name) <> ''),
  active boolean not null default true,
  spec_fields jsonb not null default '{}' check (jsonb_typeof(spec_fields) = 'object')
);
create table suppliers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (btrim(code) <> ''),
  name text not null check (btrim(name) <> ''),
  active boolean not null default true
);
create table assets (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  category_id uuid not null references asset_categories,
  department_id uuid not null references departments,
  brand text,
  model text,
  serial text,
  description text,
  lifecycle text not null default 'registered'
    check (lifecycle in ('registered','inventory','deployed','retired','disposed')),
  created_by uuid not null references users,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  archived_at timestamptz,
  archived_by uuid references users,
  archive_reason text,
  canonical_id uuid references assets,
  check (canonical_id is null or (canonical_id <> id and archived_at is not null)),
  check ((archived_at is null and archived_by is null and archive_reason is null)
      or (archived_at is not null and archived_by is not null and coalesce(btrim(archive_reason),'') <> ''))
);
create index assets_department on assets(department_id, id);
create index assets_category on assets(category_id);
create index assets_lifecycle on assets(lifecycle);
create index assets_serial_brand on assets(lower(serial), lower(brand));
create table asset_codes (
  normalized text primary key check (normalized <> ''),
  asset_id uuid not null references assets,
  display_code text not null check (btrim(display_code) <> ''),
  is_current boolean not null default true,
  issued_at timestamptz not null default now(),
  replaced_at timestamptz,
  check (is_current = (replaced_at is null))
);
create index codes_asset on asset_codes(asset_id);
create unique index one_current_code on asset_codes(asset_id) where is_current;
create table asset_financial_details (
  asset_id uuid primary key references assets,
  purchase_price numeric(18,2) check (purchase_price >= 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  acquisition_date date,
  supplier_id uuid references suppliers,
  purchase_order text,
  invoice text,
  classification text,
  useful_life_months integer check (useful_life_months > 0),
  salvage_value numeric(18,2) check (salvage_value >= 0 and (purchase_price is null or salvage_value <= purchase_price)),
  in_service_date date,
  financial_status text not null default 'pending' check (financial_status in ('pending','recorded','disposed','not_applicable')),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  check ((purchase_price is null and salvage_value is null) or currency is not null)
);
create index finance_acquisition on asset_financial_details(acquisition_date);
create table financial_balances (
  asset_id uuid not null references asset_financial_details,
  as_of date not null,
  revision integer not null check (revision > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  annual_depreciation numeric(18,2) check (annual_depreciation >= 0),
  accumulated_depreciation numeric(18,2) check (accumulated_depreciation >= 0),
  net_book_value numeric(18,2) check (net_book_value >= 0),
  source_record_id uuid,
  approved_by uuid not null references users,
  approved_at timestamptz not null default now(),
  primary key (asset_id, as_of, revision),
  check (num_nonnulls(annual_depreciation, accumulated_depreciation, net_book_value) > 0)
);
create table asset_technical_details (
  asset_id uuid primary key references assets,
  condition text check (condition in ('new','good','fair','poor','unserviceable')),
  operational_status text not null default 'unknown'
    check (operational_status in ('unknown','working','degraded','out_of_service')),
  specifications jsonb not null default '{}' check (jsonb_typeof(specifications) = 'object'),
  warranty_start date,
  warranty_expires date,
  warranty_provider text,
  remarks text,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  check (warranty_start is null or warranty_expires is null or warranty_expires >= warranty_start)
);
create table asset_assignments (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references assets,
  department_id uuid not null references departments,
  employee_id uuid references employees,
  location_id uuid not null references locations,
  started_at timestamptz not null,
  ended_at timestamptz,
  movement text not null check (movement in ('stock','deploy','assign','transfer','return')),
  reason text,
  actor_id uuid not null references users,
  check (ended_at is null or started_at < ended_at)
);
create unique index one_open_assignment on asset_assignments(asset_id) where ended_at is null;
create index assignment_history on asset_assignments(asset_id, started_at desc);
create index assignment_employee on asset_assignments(employee_id);
create index assignment_location on asset_assignments(location_id);
create table asset_maintenance_records (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references assets,
  kind text not null check (kind in ('maintenance','repair')),
  opened_on date not null,
  closed_on date,
  description text not null check (btrim(description) <> ''),
  outcome text,
  unavailable boolean not null default false,
  actor_id uuid not null references users,
  closed_by uuid references users,
  check (closed_on is null or (closed_on >= opened_on and coalesce(btrim(outcome), '') <> '' and closed_by is not null))
);
create index maintenance_asset on asset_maintenance_records(asset_id, opened_on desc);
create table asset_disposal_records (
  asset_id uuid primary key references assets,
  physical_on date not null,
  method text not null check (btrim(method) <> ''),
  evidence_reference text,
  physical_actor uuid not null references users,
  financial_on date,
  posting_reference text,
  proceeds numeric(18,2) check (proceeds >= 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  financial_actor uuid references users,
  check (financial_on is null or (financial_on >= physical_on and financial_actor is not null)),
  check (proceeds is null or currency is not null)
);
create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references users,
  actor_roles text[] not null,
  action text not null,
  target_id uuid,
  asset_id uuid references assets,
  department_id uuid references departments,
  domain text not null check (domain in ('shared','finance','technical','admin','imports')),
  previous jsonb,
  updated jsonb,
  request_id text,
  occurred_at timestamptz not null default clock_timestamp()
);
create index audit_asset on audit_logs(asset_id, occurred_at desc);
create index audit_time on audit_logs(occurred_at desc);
create table command_receipts (
  actor_id uuid not null references users,
  command_key uuid not null,
  payload jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now(),
  primary key (actor_id, command_key)
);

create function actor_id() returns uuid language sql stable security definer
set search_path = pg_catalog, itams as $$
  select id from users where active
    and current_setting('itams.aal', true) = 'aal2'
    and auth_subject::text = current_setting('itams.subject', true)
$$;
create function has_role(role_keys text[], department uuid default null) returns boolean
language sql stable security definer set search_path = pg_catalog, itams as $$
  select exists (select 1 from user_roles r where r.user_id = actor_id()
    and r.role_id = any(role_keys) and (r.department_id is null or r.department_id = department))
$$;
create function has_any_role(role_keys text[]) returns boolean language sql stable security definer
set search_path = pg_catalog, itams as $$
  select exists (select 1 from user_roles where user_id = actor_id() and role_id = any(role_keys))
$$;
create function can_see(department uuid) returns boolean language sql stable security definer
set search_path = pg_catalog, itams as $$
  select has_role(array['admin','accounting','technical','viewer'], department)
$$;
create function asset_scope(asset uuid) returns uuid language sql stable security definer
set search_path = pg_catalog, itams as $$
  select department_id from assets where id = asset
$$;
create function asset_visible(asset uuid) returns boolean language sql stable security definer
set search_path = pg_catalog, itams as $$
  select exists (select 1 from assets where id = asset and can_see(department_id)
    and (archived_at is null or has_role(array['admin','accounting','technical'])))
$$;
create function finance_visible(asset uuid) returns boolean language sql stable security definer
set search_path = pg_catalog, itams as $$
  select asset_visible(asset) and has_role(array['accounting','financial_read'], asset_scope(asset))
$$;
create function current_access() returns table(role_id text, department_id uuid)
language sql stable security definer set search_path = pg_catalog, itams as $$
  select role_id, department_id from user_roles where user_id = actor_id()
$$;
create function audit_event(event text, target uuid, asset uuid, dept uuid, area text, before jsonb, after jsonb)
returns void language sql security definer set search_path = pg_catalog, itams as $$
  insert into audit_logs(actor_id, actor_roles, action, target_id, asset_id, department_id, domain, previous, updated, request_id)
  values (actor_id(), array(select distinct role_id from current_access() order by role_id),
    event, target, asset, dept, area, before, after, nullif(current_setting('itams.request', true), ''))
$$;

do $$
declare t text;
begin
  foreach t in array array['users','roles','user_roles','departments','employees','locations','suppliers','asset_categories',
    'assets','asset_codes','asset_financial_details','financial_balances','asset_technical_details','asset_assignments',
    'asset_maintenance_records','asset_disposal_records','audit_logs','command_receipts'] loop
    execute format('alter table itams.%I enable row level security', t);
  end loop;
end $$;
create policy user_read on users for select to itams_app using (id = actor_id() or has_role(array['admin']));
create policy role_read on roles for select to itams_app using (has_role(array['admin']));
create policy grant_read on user_roles for select to itams_app using (user_id = actor_id() or has_role(array['admin']));
create policy department_read on departments for select to itams_app using (can_see(id));
create policy category_read on asset_categories for select to itams_app using (has_any_role(array['admin','accounting','technical','viewer']));
create policy employee_read on employees for select to itams_app using (can_see(department_id));
create policy location_read on locations for select to itams_app using (has_any_role(array['admin','accounting','technical','viewer']));
create policy supplier_read on suppliers for select to itams_app using (has_role(array['accounting']));
create policy asset_read on assets for select to itams_app using (can_see(department_id)
  and (archived_at is null or has_role(array['admin','accounting','technical'])));
create policy code_read on asset_codes for select to itams_app using (asset_visible(asset_id));
create policy financial_read on asset_financial_details for select to itams_app using (finance_visible(asset_id));
create policy balance_read on financial_balances for select to itams_app using (finance_visible(asset_id));
create policy technical_read on asset_technical_details for select to itams_app
  using (asset_visible(asset_id) and has_role(array['admin','technical'], asset_scope(asset_id)));
create policy assignment_read on asset_assignments for select to itams_app
  using (asset_visible(asset_id) and can_see(department_id));
create policy maintenance_read on asset_maintenance_records for select to itams_app
  using (asset_visible(asset_id) and has_role(array['admin','technical'], asset_scope(asset_id)));
create policy disposal_read on asset_disposal_records for select to itams_app using (asset_visible(asset_id));
create policy audit_read on audit_logs for select to itams_app using (
  case domain
    when 'admin' then has_role(array['admin'])
    when 'imports' then has_role(array['admin'])
    when 'finance' then (asset_id is not null and finance_visible(asset_id))
    when 'technical' then (asset_id is not null and asset_visible(asset_id) and can_see(department_id)
      and has_role(array['admin','technical']))
    when 'shared' then (asset_id is not null and asset_visible(asset_id) and can_see(department_id))
    else false
  end);

grant select on users, roles, user_roles, departments, employees, locations, suppliers, asset_categories,
  assets, asset_codes, asset_financial_details, financial_balances, asset_technical_details,
  asset_assignments, asset_maintenance_records, audit_logs to itams_app;
grant select (asset_id, physical_on, method, evidence_reference, physical_actor)
  on asset_disposal_records to itams_app;
revoke execute on all functions in schema itams from public;
grant execute on function actor_id(), has_role(text[],uuid), has_any_role(text[]), can_see(uuid),
  asset_visible(uuid), finance_visible(uuid), asset_scope(uuid), current_access() to itams_app;
reset search_path;
