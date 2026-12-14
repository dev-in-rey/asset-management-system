set search_path = itams, public;

create function normalize_code(value text) returns text language sql immutable
set search_path = pg_catalog as $$
  select upper(regexp_replace(normalize(value, NFC), '^[[:space:]]+|[[:space:]]+$', '', 'g'))
$$;
create function assert_allowed(allowed boolean) returns void language plpgsql
set search_path = pg_catalog as $$
begin
  if allowed is distinct from true then raise exception 'Access denied' using errcode = '42501'; end if;
end $$;
create function assert_valid(valid boolean, message text) returns void language plpgsql
set search_path = pg_catalog as $$
begin
  if valid is distinct from true then raise exception '%', message using errcode = '22023'; end if;
end $$;
create function assert_version(actual integer, expected integer) returns void language plpgsql
set search_path = pg_catalog as $$
begin
  if actual is distinct from expected then
    raise exception 'This record changed. Reload and try again.' using errcode = '40001';
  end if;
end $$;
create function validate_archive(asset assets) returns void language plpgsql
set search_path = pg_catalog, itams as $$
begin
  perform assert_valid(not exists(select from asset_assignments where asset_id = asset.id and ended_at is null)
    and not exists(select from asset_maintenance_records where asset_id = asset.id and closed_on is null),
    'Close current assignments and maintenance before archival');
end $$;
create function put_code(asset uuid, label text) returns void language plpgsql
set search_path = pg_catalog, itams as $$
declare
  code text := normalize_code(label);
  owner uuid;
begin
  perform assert_valid(code is not null and code <> '', 'An asset code is required');
  select asset_id into owner from asset_codes where normalized = code;
  perform assert_valid(owner is null or owner = asset, 'That asset code is already reserved');
  update asset_codes set is_current = false, replaced_at = clock_timestamp()
    where asset_id = asset and is_current and normalized <> code;
  insert into asset_codes(normalized, asset_id, display_code) values (code, asset, label)
    on conflict (normalized) do update set display_code = excluded.display_code, is_current = true, replaced_at = null
    where asset_codes.asset_id = excluded.asset_id;
  perform assert_valid(found, 'That asset code is already reserved');
end $$;

create function register_asset(p jsonb, legacy boolean default false) returns uuid language plpgsql
set search_path = pg_catalog, itams as $$
declare new_asset assets; dept uuid := (p->>'department_id')::uuid; cat uuid := (p->>'category_id')::uuid;
begin
  perform assert_allowed(has_role(array['accounting','technical'], dept));
  perform assert_valid(exists(select from departments where id = dept and active)
    and exists(select from asset_categories where id = cat and active), 'Select an active department and category');
  insert into assets(name, category_id, department_id, brand, model, serial, description, created_by)
    values (p->>'name', cat, dept, p->>'brand', p->>'model', p->>'serial', p->>'description', actor_id())
    returning * into new_asset;
  if not legacy or p->>'code' is not null then perform put_code(new_asset.id, p->>'code'); end if;
  perform audit_event('asset.register', new_asset.id, new_asset.id, dept, 'shared', null,
    to_jsonb(new_asset) || jsonb_build_object('code', p->>'code', 'legacy_reason', p->>'reason'));
  return new_asset.id;
end $$;

create function edit_finance(a assets, p jsonb) returns void language plpgsql
set search_path = pg_catalog, itams as $$
declare prior asset_financial_details; changed asset_financial_details;
begin
  perform assert_allowed(has_role(array['accounting'], a.department_id));
  select * into prior from asset_financial_details where asset_id = a.id;
  perform assert_version(coalesce(prior.version,0), (p->>'version')::integer);
  perform assert_valid(prior.financial_status is null or prior.financial_status in ('pending','recorded'), 'Financial record is closed');
  perform assert_valid(not exists(select from financial_balances
    where asset_id = a.id and currency is distinct from p->>'currency'), 'Currency conflicts with approved balances');
  insert into asset_financial_details(asset_id,purchase_price,currency,acquisition_date,supplier_id,purchase_order,
    invoice,classification,useful_life_months,salvage_value,in_service_date,financial_status)
  values(a.id,(p->>'purchase_price')::numeric,p->>'currency',(p->>'acquisition_date')::date,(p->>'supplier_id')::uuid,
    p->>'purchase_order',p->>'invoice',p->>'classification',(p->>'useful_life_months')::integer,(p->>'salvage_value')::numeric,
    (p->>'in_service_date')::date,case when p->>'purchase_price' is not null and p->>'acquisition_date' is not null
      then 'recorded' else 'pending' end)
  on conflict(asset_id) do update set purchase_price=excluded.purchase_price,currency=excluded.currency,
    acquisition_date=excluded.acquisition_date,supplier_id=excluded.supplier_id,purchase_order=excluded.purchase_order,
    invoice=excluded.invoice,classification=excluded.classification,useful_life_months=excluded.useful_life_months,
    salvage_value=excluded.salvage_value,in_service_date=excluded.in_service_date,financial_status=excluded.financial_status,
    version=asset_financial_details.version+1,updated_at=clock_timestamp() returning * into changed;
  perform audit_event('finance.update',a.id,a.id,a.department_id,'finance',to_jsonb(prior),to_jsonb(changed));
end $$;

create function add_balance(a assets, p jsonb, source_id uuid default null) returns void language plpgsql
set search_path = pg_catalog, itams as $$
declare changed financial_balances; prior financial_balances; balance_date date := (p->>'as_of')::date;
begin
  perform assert_allowed(has_role(array['accounting'], a.department_id));
  perform assert_valid(exists(select from asset_financial_details where asset_id = a.id and currency = p->>'currency'),
    'Balance currency must match the financial record');
  select * into prior from financial_balances where asset_id=a.id and as_of=balance_date order by revision desc limit 1;
  if source_id is not null then
    perform assert_valid(prior.revision is null, 'A balance already exists for this date');
  end if;
  insert into financial_balances(asset_id,as_of,revision,currency,annual_depreciation,accumulated_depreciation,
    net_book_value,source_record_id,approved_by)
  values(a.id,balance_date,coalesce(prior.revision,0)+1,p->>'currency',(p->>'annual_depreciation')::numeric,
    (p->>'accumulated_depreciation')::numeric,(p->>'net_book_value')::numeric,source_id,actor_id()) returning * into changed;
  perform audit_event('finance.balance',a.id,a.id,a.department_id,'finance',to_jsonb(prior),to_jsonb(changed));
end $$;

create function edit_technical(a assets, p jsonb) returns void language plpgsql
set search_path = pg_catalog, itams as $$
declare prior asset_technical_details; changed asset_technical_details; fields jsonb; specs jsonb := coalesce(p->'specifications','{}');
begin
  perform assert_allowed(has_role(array['technical'],a.department_id));
  select * into prior from asset_technical_details where asset_id=a.id;
  perform assert_version(coalesce(prior.version,0),(p->>'version')::integer);
  select spec_fields into fields from asset_categories where id=a.category_id;
  perform assert_valid(not exists (select from jsonb_each(specs) field
    where jsonb_typeof(field.value) <> 'string' or (fields <> '{}' and not (fields ? field.key))),
    'Specifications must match the category and use text values');
  insert into asset_technical_details(asset_id,condition,operational_status,specifications,warranty_start,
    warranty_expires,warranty_provider,remarks)
  values(a.id,p->>'condition',coalesce(p->>'operational_status','unknown'),specs,
    (p->>'warranty_start')::date,(p->>'warranty_expires')::date,p->>'warranty_provider',p->>'remarks')
  on conflict(asset_id) do update set condition=excluded.condition,operational_status=excluded.operational_status,
    specifications=excluded.specifications,warranty_start=excluded.warranty_start,warranty_expires=excluded.warranty_expires,
    warranty_provider=excluded.warranty_provider,remarks=excluded.remarks,version=asset_technical_details.version+1,
    updated_at=clock_timestamp() returning * into changed;
  perform audit_event('technical.update',a.id,a.id,a.department_id,'technical',to_jsonb(prior),to_jsonb(changed));
end $$;

create function move_asset(a assets, p jsonb) returns void language plpgsql
set search_path = pg_catalog, itams as $$
declare
  dept uuid := (p->>'department_id')::uuid;
  loc uuid := (p->>'location_id')::uuid;
  emp uuid := (p->>'employee_id')::uuid;
  movement_type text := p->>'movement';
  next_state text := case when movement_type in ('stock','return') then 'inventory' else 'deployed' end;
  prior asset_assignments;
  changed asset_assignments;
  instant timestamptz;
begin
  perform assert_allowed(has_role(array['technical'],a.department_id) and has_role(array['technical'],dept));
  perform assert_version(a.version,(p->>'version')::integer);
  perform assert_valid(case movement_type
    when 'stock' then a.lifecycle in ('registered','inventory') and emp is null
    when 'return' then a.lifecycle='deployed' and emp is null
    when 'deploy' then a.lifecycle='inventory'
    when 'assign' then a.lifecycle in ('inventory','deployed') and emp is not null
    when 'transfer' then a.lifecycle='deployed'
    else false end, 'Movement is invalid for the current lifecycle or employee');
  perform assert_valid(not exists(select from asset_maintenance_records where asset_id=a.id and unavailable and closed_on is null),
    'Close blocking maintenance before movement');
  perform assert_valid(exists(select from departments where id=dept and active)
    and exists(select from locations where id=loc and active)
    and (emp is null or exists(select from employees where id=emp and department_id=dept and active)),
    'Select an active department, location, and employee from the destination department');
  select * into prior from asset_assignments where asset_id=a.id and ended_at is null;
  instant := greatest(clock_timestamp(), prior.started_at + interval '1 microsecond');
  update asset_assignments set ended_at=instant where id=prior.id;
  insert into asset_assignments(asset_id,department_id,employee_id,location_id,started_at,movement,reason,actor_id)
    values(a.id,dept,emp,loc,instant,movement_type,p->>'reason',actor_id()) returning * into changed;
  update assets set department_id=dept,lifecycle=next_state,version=version+1,updated_at=instant where id=a.id;
  perform audit_event('asset.'||movement_type,changed.id,a.id,dept,'technical',to_jsonb(prior),to_jsonb(changed));
end $$;

create function manage_asset(action text, a assets, p jsonb) returns void language plpgsql
set search_path = pg_catalog, itams as $$
declare changed assets; disposal asset_disposal_records; old_code text; maintenance asset_maintenance_records;
  old_maintenance asset_maintenance_records; area text := 'shared';
begin
  if action in ('identity','archive','retire','dispose') then
    perform assert_version(a.version,(p->>'version')::integer);
  end if;
  case action
    when 'identity' then
      perform assert_allowed(has_role(array['admin']));
      select display_code into old_code from asset_codes where asset_id=a.id and is_current;
      perform put_code(a.id,p->>'code');
      perform assert_valid(exists(select from asset_categories where id=(p->>'category_id')::uuid and active),
        'Select an active category');
      update assets set name=p->>'name',category_id=(p->>'category_id')::uuid,brand=p->>'brand',model=p->>'model',
        serial=p->>'serial',description=p->>'description',version=version+1,updated_at=clock_timestamp()
        where id=a.id returning * into changed;
      perform audit_event('asset.identity',a.id,a.id,a.department_id,'shared',to_jsonb(a)||jsonb_build_object('code',old_code),
        to_jsonb(changed)||jsonb_build_object('code',p->>'code'));
      return;
    when 'retire' then
      perform assert_allowed(has_role(array['technical'],a.department_id));
      perform assert_valid(coalesce(btrim(p->>'reason'),'')<>'','Enter a retirement reason');
      perform assert_valid(a.lifecycle in ('registered','inventory','deployed')
        and not exists(select from asset_maintenance_records where asset_id=a.id and closed_on is null),
        'Close maintenance before retiring an active asset');
      update asset_assignments set ended_at=greatest(clock_timestamp(),started_at+interval '1 microsecond')
        where asset_id=a.id and ended_at is null;
      update assets set lifecycle='retired',version=version+1,updated_at=clock_timestamp() where id=a.id returning * into changed;
    when 'dispose' then
      perform assert_allowed(has_role(array['technical'],a.department_id));
      perform assert_valid(a.lifecycle='retired', 'Retire the asset before disposal');
      perform assert_valid((p->>'date')::date <= current_date, 'Physical disposal date cannot be in the future');
      insert into asset_disposal_records(asset_id,physical_on,method,evidence_reference,physical_actor)
        values(a.id,(p->>'date')::date,p->>'method',p->>'reference',actor_id());
      update assets set lifecycle='disposed',version=version+1,updated_at=clock_timestamp() where id=a.id returning * into changed;
    when 'post_disposal' then
      perform assert_allowed(has_role(array['accounting'],a.department_id));
      perform assert_valid(a.lifecycle='disposed', 'Record physical disposal first');
      select * into disposal from asset_disposal_records where asset_id=a.id;
      perform assert_valid(disposal.financial_actor is null, 'Disposal is already closed');
      perform assert_valid(not (coalesce((p->>'not_applicable')::boolean,false) and exists(
        select from asset_financial_details where asset_id=a.id and (purchase_price is not null or acquisition_date is not null))),
        'An asset with recorded acquisition details requires financial disposal posting');
      perform assert_valid((p->>'date')::date <= current_date and
        (coalesce((p->>'not_applicable')::boolean,false) or coalesce(btrim(p->>'reference'),'') <> ''),
        'Enter a valid posting date and posting reference');
      perform assert_valid(p->>'proceeds' is null or not exists(
        select from asset_financial_details where asset_id=a.id and currency is not null and currency <> p->>'currency'),
        'Disposal currency must match acquisition currency');
      update asset_disposal_records set financial_on=(p->>'date')::date,posting_reference=p->>'reference',
        proceeds=(p->>'proceeds')::numeric,currency=p->>'currency',financial_actor=actor_id() where asset_id=a.id;
      insert into asset_financial_details(asset_id,financial_status)
        values(a.id,case when (p->>'not_applicable')::boolean then 'not_applicable' else 'disposed' end)
        on conflict(asset_id) do update set financial_status=excluded.financial_status,
          version=asset_financial_details.version+1,updated_at=clock_timestamp();
      perform audit_event('asset.post_disposal',a.id,a.id,a.department_id,'finance',null,p);
      return;
    when 'archive' then
      perform assert_allowed(has_role(array['admin']));
      perform validate_archive(a);
      perform assert_valid(a.lifecycle='disposed' and exists(select from asset_financial_details
        where asset_id=a.id and financial_status in ('disposed','not_applicable')), 'Complete physical and financial disposal before archival');
      update assets set archived_at=clock_timestamp(),archived_by=actor_id(),archive_reason=p->>'reason',
        version=version+1,updated_at=clock_timestamp() where id=a.id returning * into changed;
    when 'maintenance_open' then
      perform assert_allowed(has_role(array['technical'],a.department_id));
      perform assert_valid(a.lifecycle not in ('retired','disposed'), 'Asset is retired or disposed');
      insert into asset_maintenance_records(asset_id,kind,opened_on,description,unavailable,actor_id)
        values(a.id,p->>'kind',(p->>'date')::date,p->>'description',coalesce((p->>'unavailable')::boolean,false),actor_id())
        returning * into maintenance;
      perform audit_event('maintenance.open',maintenance.id,a.id,a.department_id,'technical',null,to_jsonb(maintenance));
      return;
    when 'maintenance_close' then
      perform assert_allowed(has_role(array['technical'],a.department_id));
      select * into old_maintenance from asset_maintenance_records where id=(p->>'record_id')::uuid and asset_id=a.id and closed_on is null;
      perform assert_valid(found,'Maintenance record is unavailable or already closed');
      update asset_maintenance_records set closed_on=(p->>'date')::date,outcome=p->>'outcome',closed_by=actor_id()
        where id=old_maintenance.id returning * into maintenance;
      perform audit_event('maintenance.close',maintenance.id,a.id,a.department_id,'technical',to_jsonb(old_maintenance),to_jsonb(maintenance));
      return;
    else raise exception 'Unknown asset command' using errcode='22023';
  end case;
  perform audit_event('asset.'||action,a.id,a.id,a.department_id,area,to_jsonb(a),
    to_jsonb(changed)||jsonb_build_object('reason',p->>'reason','method',p->>'method','reference',p->>'reference'));
end $$;

create function asset_command(action text, p jsonb, command_key uuid default null) returns jsonb
language plpgsql security definer set search_path = pg_catalog, itams as $$
declare
  a assets;
  asset uuid;
  result jsonb;
  receipt command_receipts;
  actor uuid := actor_id();
  command_payload jsonb := jsonb_build_array(action,p);
begin
  perform assert_allowed(actor is not null);
  if command_key is not null then
    perform pg_advisory_xact_lock(hashtextextended(actor::text||command_key::text,0));
    select * into receipt from command_receipts r where r.actor_id=actor and r.command_key=asset_command.command_key;
    if found then
      perform assert_valid(receipt.payload=command_payload,'Idempotency key was used for a different request');
      perform assert_allowed(asset_visible((receipt.result->>'id')::uuid));
      return receipt.result;
    end if;
  end if;
  if action='register' then
    asset := register_asset(p);
  else
    asset := (p->>'id')::uuid;
    perform assert_allowed(asset_visible(asset));
    select * into a from assets where id=asset for update;
    perform assert_allowed(can_see(a.department_id));
    perform assert_valid(a.archived_at is null,'Asset is archived');
    case action
      when 'finance' then perform edit_finance(a,p);
      when 'balance' then perform add_balance(a,p);
      when 'technical' then perform edit_technical(a,p);
      when 'move' then perform move_asset(a,p);
      else perform manage_asset(action,a,p);
    end case;
  end if;
  result := jsonb_build_object('id',asset);
  if command_key is not null then insert into command_receipts values(actor,command_key,command_payload,result); end if;
  return result;
end $$;

revoke execute on all functions in schema itams from public;
grant execute on function asset_command(text,jsonb,uuid) to itams_app;
reset search_path;
