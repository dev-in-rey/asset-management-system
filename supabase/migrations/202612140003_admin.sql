set search_path = itams, public;

create function admin_command(action text, p jsonb) returns uuid language plpgsql security definer
set search_path = pg_catalog, itams as $$
declare
  target uuid := (p->>'id')::uuid;
  dept uuid := (p->>'department_id')::uuid;
  code text := normalize_code(p->>'code');
  before_row jsonb;
  after_row jsonb;
  target_table text;
  parent_kind text;
  user_active boolean;
  role_key text := p->>'role_id';
begin
  perform assert_allowed(has_role(array['admin']));
  if action in ('invite','activate','grant','revoke') then
    perform pg_advisory_xact_lock(1014026);
    perform assert_allowed(has_role(array['admin']));
    if action='invite' then
      insert into users(auth_subject,email,name,active) values ((p->>'subject')::uuid,lower(p->>'email'),p->>'name',true)
        returning id,to_jsonb(users) into target,after_row;
    else
      select active,to_jsonb(users) into user_active,before_row from users where id=target for update;
      perform assert_valid(found,'User is unavailable');
      perform assert_valid(target <> actor_id(),'Another administrator must change your access');
      if action='activate' then
        if not (p->>'active')::boolean and exists(select from user_roles where user_id=target and role_id='admin') then
          perform assert_valid(exists(select from users u join user_roles r on r.user_id=u.id
            where u.id<>target and u.active and r.role_id='admin'), 'At least one administrator must remain active');
        end if;
        update users set active=(p->>'active')::boolean where id=target returning to_jsonb(users) into after_row;
      elsif action='grant' then
        insert into user_roles(user_id,role_id,department_id,granted_by) values(target,role_key,dept,actor_id())
          returning to_jsonb(user_roles) into after_row;
      else
        if role_key='admin' then
          perform assert_valid(exists(select from users u join user_roles r on r.user_id=u.id
            where u.id<>target and u.active and r.role_id='admin'), 'At least one administrator must remain active');
        end if;
        delete from user_roles where user_id=target and role_id=role_key and department_id is not distinct from dept
          returning to_jsonb(user_roles) into before_row;
        perform assert_valid(found,'Role grant is unavailable');
      end if;
    end if;
  else
    target_table := case action when 'department' then 'departments' when 'employee' then 'employees'
      when 'location' then 'locations' when 'category' then 'asset_categories' when 'supplier' then 'suppliers' end;
    perform assert_valid(target_table is not null,'Unknown settings action');
    if target is not null then
      execute format('select to_jsonb(t) from itams.%I t where id=$1 for update',target_table) into before_row using target;
      perform assert_valid(before_row is not null,'Reference record is unavailable');
    end if;
    if action='employee' then
      perform assert_valid(exists(select from departments where id=dept and active),'Select an active department');
    elsif action='location' then
      select kind into parent_kind from locations where id=(p->>'parent_id')::uuid and active;
      perform assert_valid(case p->>'kind'
        when 'building' then p->>'parent_id' is null
        when 'floor' then parent_kind='building'
        when 'room' then parent_kind='floor'
        else false end, 'Select a valid building or floor parent');
      perform assert_valid(target is null or p->>'kind'=before_row->>'kind','Location type is permanent');
    end if;
    target := coalesce(target, gen_random_uuid());
    if action='employee' then
      insert into employees(id,code,name,department_id,active) values(target,code,p->>'name',dept,coalesce((p->>'active')::boolean,true))
        on conflict(id) do update set code=excluded.code,name=excluded.name,department_id=excluded.department_id,active=excluded.active
        returning to_jsonb(employees) into after_row;
    elsif action='location' then
      insert into locations(id,code,name,kind,parent_id,active)
        values(target,code,p->>'name',p->>'kind',(p->>'parent_id')::uuid,coalesce((p->>'active')::boolean,true))
        on conflict(id) do update set code=excluded.code,name=excluded.name,parent_id=excluded.parent_id,active=excluded.active
        returning to_jsonb(locations) into after_row;
    elsif action='category' then
      insert into asset_categories(id,code,name,active,spec_fields)
        values(target,code,p->>'name',coalesce((p->>'active')::boolean,true),coalesce(p->'spec_fields','{}'))
        on conflict(id) do update set code=excluded.code,name=excluded.name,active=excluded.active,spec_fields=excluded.spec_fields
        returning to_jsonb(asset_categories) into after_row;
    else
      execute format('insert into itams.%1$I(id,code,name,active) values($1,$2,$3,$4)
        on conflict(id) do update set code=excluded.code,name=excluded.name,active=excluded.active returning to_jsonb(%1$I)',target_table)
        into after_row using target,code,p->>'name',coalesce((p->>'active')::boolean,true);
    end if;
  end if;
  perform audit_event('admin.'||action,target,null,dept,'admin',before_row,after_row);
  return target;
end $$;

create function admin_suppliers() returns setof suppliers language sql stable security definer
set search_path=pg_catalog,itams as $$
  select * from suppliers where has_role(array['admin'])
$$;

create function log_export(report text, row_count integer) returns void language plpgsql security definer
set search_path=pg_catalog,itams as $$
begin
  perform assert_allowed(has_any_role(array['export']));
  perform audit_event('report.export',null,null,null,'admin',null,jsonb_build_object('report',report,'rows',row_count));
end $$;

create function technical_summary(asset uuid) returns jsonb language sql stable security definer
set search_path=pg_catalog,itams as $$
  select jsonb_build_object('condition',t.condition,'operational_status',t.operational_status)
  from asset_technical_details t where t.asset_id=asset and asset_visible(asset)
    and has_role(array['admin','technical','viewer'],asset_scope(asset))
$$;

create function asset_health(asset uuid) returns jsonb language sql stable security definer
set search_path=pg_catalog,itams as $$
  select jsonb_build_object(
    'incomplete',not exists(select from asset_codes c where c.asset_id=asset and c.is_current)
      or not exists(select from asset_financial_details f where f.asset_id=asset)
      or not exists(select from asset_technical_details t where t.asset_id=asset),
    'maintenance',exists(select from asset_maintenance_records m where m.asset_id=asset and m.closed_on is null),
    'unavailable',exists(select from asset_maintenance_records m where m.asset_id=asset and m.closed_on is null and m.unavailable)
  ) where asset_visible(asset)
$$;
revoke execute on all functions in schema itams from public;
grant execute on function admin_command(text,jsonb),admin_suppliers(),log_export(text,integer),
  technical_summary(uuid),asset_health(uuid) to itams_app;
reset search_path;
