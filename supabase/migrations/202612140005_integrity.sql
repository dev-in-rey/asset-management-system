set search_path=itams,public;

create function assignment_overlap() returns trigger language plpgsql set search_path=pg_catalog,itams as $$
begin
  perform 1 from assets where id=new.asset_id for update;
  perform assert_valid(not exists(select from asset_assignments x where x.asset_id=new.asset_id and x.id<>new.id
    and tstzrange(x.started_at,x.ended_at,'[)') && tstzrange(new.started_at,new.ended_at,'[)')),
    'Assignment intervals cannot overlap');
  return new;
end $$;
create trigger assignment_overlap_guard before insert or update of asset_id,started_at,ended_at on asset_assignments
for each row execute function assignment_overlap();

create function archive_issue_guard() returns trigger language plpgsql set search_path=pg_catalog,itams as $$
begin
  if old.archived_at is null and new.archived_at is not null then
    perform assert_valid(not exists(select from import_records where asset_id=new.id and state in ('pending','failed')),
      'Resolve pending import records before archiving');
  end if;
  return new;
end $$;
create trigger archive_issue_guard before update of archived_at on assets for each row execute function archive_issue_guard();

create function confirm_duplicate(duplicate uuid, survivor uuid, expected_version integer, reason text)
returns uuid language plpgsql security definer set search_path=pg_catalog,itams as $$
declare source_asset assets; target_asset assets; source_codes jsonb;
begin
  perform assert_allowed(has_role(array['admin']));
  perform assert_valid(duplicate<>survivor and coalesce(btrim(reason),'')<>'','Select a different asset and enter the resolution reason');
  perform 1 from assets where id in (duplicate,survivor) order by id for update;
  select * into source_asset from assets where id=duplicate and archived_at is null;
  select * into target_asset from assets where id=survivor and archived_at is null;
  perform assert_valid(source_asset.id is not null and target_asset.id is not null,'Both records must be active and available');
  perform assert_version(source_asset.version,expected_version);
  perform assert_valid(source_asset.lifecycle in ('registered','inventory') and
    not exists(select from asset_disposal_records where asset_id=duplicate),
    'Only registered or inventory records without a disposal can be confirmed as duplicates');
  update asset_assignments set ended_at=greatest(clock_timestamp(),started_at+interval '1 microsecond')
    where asset_id=duplicate and ended_at is null and employee_id is null;
  perform validate_archive(source_asset);
  perform assert_valid(not exists(select from asset_financial_details where asset_id=duplicate)
    or (exists(select from asset_financial_details where asset_id=survivor) and has_role(array['accounting'])),
    'An administrator with Accounting access must verify that financial information is recorded on the selected survivor');
  perform assert_valid(not exists(select from asset_technical_details where asset_id=duplicate)
    or (exists(select from asset_technical_details where asset_id=survivor) and has_role(array['technical'])),
    'An administrator with Technical Support access must verify that technical information is recorded on the selected survivor');
  select jsonb_agg(to_jsonb(c)) into source_codes from asset_codes c where asset_id=duplicate;
  update asset_codes set asset_id=survivor,is_current=false,replaced_at=coalesce(replaced_at,clock_timestamp()) where asset_id=duplicate;
  update assets set archived_at=clock_timestamp(),archived_by=actor_id(),archive_reason=reason,canonical_id=survivor,
    version=version+1,updated_at=clock_timestamp() where id=duplicate;
  update assets set version=version+1,updated_at=clock_timestamp() where id=survivor;
  perform audit_event('asset.duplicate_archived',duplicate,duplicate,source_asset.department_id,'shared',
    jsonb_build_object('asset',to_jsonb(source_asset),'codes',source_codes),jsonb_build_object('canonical_id',survivor,'reason',reason));
  perform audit_event('asset.duplicate_linked',duplicate,survivor,target_asset.department_id,'shared',null,
    jsonb_build_object('duplicate_id',duplicate,'reason',reason));
  return survivor;
end $$;

create function financial_disposal(asset uuid) returns jsonb language sql stable security definer
set search_path=pg_catalog,itams as $$
  select jsonb_build_object('date',financial_on,'reference',posting_reference,'proceeds',proceeds,'currency',currency)
  from asset_disposal_records where asset_id=asset and financial_on is not null and finance_visible(asset)
$$;
drop policy supplier_read on suppliers;
create policy supplier_read on suppliers for select to itams_app using (
  has_role(array['accounting']) or exists (select from asset_financial_details f where f.supplier_id=suppliers.id)
);

revoke execute on all functions in schema itams from public;
grant execute on function confirm_duplicate(uuid,uuid,integer,text),financial_disposal(uuid) to itams_app;
reset search_path;

-- Hosted Supabase supplies Storage. The embedded test database does not.
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets(id,name,public,file_size_limit)
      values('itams-import-quarantine','itams-import-quarantine',false,20971520)
      on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit;
  end if;
end $$;
