set search_path = itams, public;

create table import_batches (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('accounting','technical')),
  filename text not null,
  object_key text not null unique,
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  byte_size integer not null check (byte_size between 1 and 20971520),
  mapping jsonb,
  headers jsonb not null default '[]',
  sheet text,
  revision integer not null default 0,
  state text not null default 'uploaded' check (state in ('uploaded','parsing','review','approved','queued','complete','failed')),
  error text,
  uploaded_by uuid not null references users,
  approved_by uuid references users,
  confirmed_by uuid references users,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index import_file on import_batches(source,checksum);
create table import_records (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references import_batches,
  row_number integer not null check (row_number > 1),
  raw jsonb not null,
  normalized jsonb not null,
  fingerprint text not null,
  classification text not null default 'invalid' check (classification in
    ('matched','accounting_only','technical_only','duplicate','conflict','missing_identifier','invalid')),
  note text,
  asset_id uuid references assets,
  asset_version integer,
  domain_version integer,
  decision text not null default 'review' check (decision in ('review','apply','create','skip','defer')),
  reason text,
  state text not null default 'pending' check (state in ('pending','applied','skipped','failed','deferred')),
  unique(batch_id,row_number)
);
create index import_records_asset on import_records(asset_id);
create index import_records_batch_state on import_records(batch_id,state,row_number);
create index import_fingerprint on import_records(fingerprint) where state='applied';
alter table financial_balances add foreign key (source_record_id) references import_records;
create table reconciliation_issues (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null unique references import_records,
  kind text not null,
  details text,
  resolution text,
  resolved_by uuid references users,
  resolved_at timestamptz
);
create table import_jobs (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references import_batches,
  stage text not null check (stage in ('parse','apply')),
  lease uuid,
  lease_until timestamptz,
  attempts integer not null default 0,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index one_open_job on import_jobs(batch_id) where completed_at is null;
create index import_jobs_open on import_jobs(created_at,lease_until) where completed_at is null;

create function import_visible(batch uuid) returns boolean language sql stable security definer
set search_path=pg_catalog,itams as $$
  select exists(select from import_batches where id=batch and has_role(array['admin',source]))
$$;
alter table import_batches enable row level security;
alter table import_records enable row level security;
alter table reconciliation_issues enable row level security;
alter table import_jobs enable row level security;
create policy batch_read on import_batches for select to itams_app using (has_role(array['admin',source]));
create policy row_read on import_records for select to itams_app using (exists (
  select from import_batches b where b.id=batch_id and
    (has_role(array[b.source]) or (has_role(array['admin']) and
      (b.source='technical' or has_role(array['financial_read']))))
));
create policy issue_read on reconciliation_issues for select to itams_app using
  (exists(select from import_records r where r.id=record_id));
grant select on import_batches,import_records,reconciliation_issues to itams_app;

create function import_command(action text,p jsonb) returns jsonb language plpgsql security definer
set search_path=pg_catalog,itams as $$
declare
  batch uuid := (p->>'id')::uuid;
  b import_batches;
  r import_records;
  target assets;
  field_version integer;
  user_id uuid := actor_id();
  row_action text := p->>'decision';
begin
  perform assert_allowed(user_id is not null);
  if action='upload' then
    perform assert_allowed(has_role(array['admin',p->>'source']));
    perform assert_valid(p->>'source' in ('accounting','technical'),'Invalid import source');
    batch := gen_random_uuid();
    insert into import_batches(id,source,filename,object_key,checksum,byte_size,uploaded_by)
      values(batch,p->>'source',p->>'filename',batch::text||'/'||gen_random_uuid()::text,p->>'checksum',(p->>'bytes')::integer,user_id)
      returning * into b;
    perform audit_event('import.upload',batch,null,null,'imports',null,jsonb_build_object('source',b.source,'checksum',b.checksum));
    return jsonb_build_object('id',batch,'object_key',b.object_key);
  end if;
  perform assert_allowed(import_visible(batch));
  select * into b from import_batches where id=batch for update;
  case action
    when 'inspect' then
      perform assert_valid(b.state in ('uploaded','failed') and not exists(
        select from import_records where batch_id=batch),'File inspection is unavailable for this batch');
      update import_batches set mapping=null,sheet=p->>'sheet',state='parsing',error=null,updated_at=now() where id=batch;
      insert into import_jobs(batch_id,stage) values(batch,'parse');
    when 'map' then
      perform assert_valid(b.state in ('uploaded','failed','review'), 'This batch cannot be remapped');
      perform assert_valid(not exists(select from import_records where batch_id=batch and state='applied'),
        'Create a new batch to remap an import with committed rows');
      perform assert_valid(jsonb_typeof(p->'mapping')='object'
        and (p->'mapping' ? 'code' or p->'mapping' ? 'serial'), 'Map at least Asset code or Serial');
      delete from reconciliation_issues where record_id in (select id from import_records where batch_id=batch);
      delete from import_records where batch_id=batch;
      update import_batches set mapping=p->'mapping',sheet=p->>'sheet',state='parsing',revision=revision+1,
        error=null,approved_by=null,confirmed_by=null,updated_at=now() where id=batch;
      insert into import_jobs(batch_id,stage) values(batch,'parse');
    when 'resolve' then
      perform assert_valid(b.state in ('review','complete'), 'The batch is not open for review');
      select * into r from import_records where id=(p->>'record_id')::uuid and batch_id=batch for update;
      perform assert_valid(found and r.state<>'applied','Row is unavailable or already applied');
      perform assert_valid(row_action in ('apply','create','skip','defer') and coalesce(btrim(p->>'reason'),'')<>'',
        'Choose a decision and enter a reason');
      if row_action in ('create','apply') then
        perform assert_valid(r.classification<>'invalid','Correct invalid values in the source workbook');
      end if;
      if row_action='apply' then
        select * into target from assets where id=coalesce((p->>'asset_id')::uuid,r.asset_id) and archived_at is null;
        perform assert_valid(found,'Select an active target asset');
        if b.source='accounting' then
          select version into field_version from asset_financial_details where asset_id=target.id;
        else
          select version into field_version from asset_technical_details where asset_id=target.id;
        end if;
      end if;
      if row_action='create' then
        perform assert_valid(r.normalized->>'name' is not null and r.normalized->>'department_id' is not null
          and r.normalized->>'category_id' is not null,'Creation requires a name, department, and category');
      end if;
      update import_records set decision=row_action,reason=p->>'reason',state='pending',asset_id=target.id,
        asset_version=target.version,domain_version=coalesce(field_version,0) where id=r.id;
      update reconciliation_issues set resolution=p->>'reason',resolved_by=user_id,resolved_at=now() where record_id=r.id;
      update import_batches set state='review',revision=revision+1,approved_by=null,confirmed_by=null,updated_at=now() where id=batch;
    when 'approve' then
      perform assert_allowed(has_role(array[b.source]));
      perform assert_version(b.revision,(p->>'revision')::integer);
      perform assert_valid(b.state='review' and not exists(select from import_records
        where batch_id=batch and state in ('pending','failed') and decision='review'),
        'Resolve or defer every open row before approval');
      update import_batches set state='approved',approved_by=user_id,updated_at=now() where id=batch;
    when 'confirm' then
      perform assert_allowed(has_role(array['admin']));
      perform assert_version(b.revision,(p->>'revision')::integer);
      perform assert_valid(b.state='approved' and b.approved_by is not null,'Domain approval is required');
      update import_batches set state='queued',confirmed_by=user_id,updated_at=now() where id=batch;
      insert into import_jobs(batch_id,stage) values(batch,'apply');
    when 'failure_export' then
      perform assert_allowed(has_role(array[b.source]) or
        (has_role(array['admin']) and (b.source='technical' or has_role(array['financial_read']))));
    else raise exception 'Unknown import action' using errcode='22023';
  end case;
  perform audit_event('import.'||action,batch,null,null,'imports',null,
    jsonb_build_object('record_id',r.id,'decision',row_action,'revision',b.revision));
  return jsonb_build_object('id',batch);
end $$;

create function claim_import() returns jsonb language plpgsql security definer
set search_path=pg_catalog,itams as $$
declare job import_jobs; b import_batches;
begin
  select * into job from import_jobs where completed_at is null and (lease_until is null or lease_until<now())
    order by created_at limit 1 for update skip locked;
  if not found then return null; end if;
  update import_jobs set lease=gen_random_uuid(),lease_until=now()+interval '10 minutes',attempts=attempts+1
    where id=job.id returning * into job;
  select * into b from import_batches where id=job.batch_id;
  return jsonb_build_object('id',job.id,'lease',job.lease,'stage',job.stage,'batch_id',b.id,'mapping',b.mapping,
    'filename',b.filename,'object_key',b.object_key,'checksum',b.checksum,'byte_size',b.byte_size,
    'source',b.source,'sheet',b.sheet,'attempts',job.attempts);
end $$;

create function owned_job(job_id uuid,token uuid,job_stage text default null) returns import_jobs
language plpgsql set search_path=pg_catalog,itams as $$
declare job import_jobs;
begin
  select * into job from import_jobs where id=job_id and lease=token and lease_until>now() and completed_at is null for update;
  perform assert_allowed(found and (job_stage is null or job.stage=job_stage));
  return job;
end $$;

create function import_reference_data(job_id uuid, token uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,itams as $$
begin
  perform owned_job(job_id,token,'parse');
  return jsonb_build_object(
    'departments',(select coalesce(jsonb_object_agg(code,id),'{}') from departments where active),
    'categories',(select coalesce(jsonb_object_agg(code,id),'{}') from asset_categories where active),
    'suppliers',(select coalesce(jsonb_object_agg(code,id),'{}') from suppliers where active),
    'locations',(select coalesce(jsonb_object_agg(code,id),'{}') from locations where active),
    'employees',(select coalesce(jsonb_object_agg(code,id),'{}') from employees where active));
end $$;

create function stage_import(job_id uuid,token uuid,rows jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,itams as $$
declare job import_jobs := owned_job(job_id,token,'parse');
begin
  insert into import_records(batch_id,row_number,raw,normalized,fingerprint,note)
    select job.batch_id,(r->>'row_number')::integer,r->'raw',r->'normalized',r->>'fingerprint',r->>'error'
    from jsonb_array_elements(rows) r
    on conflict(batch_id,row_number) do update set raw=excluded.raw,normalized=excluded.normalized,
      fingerprint=excluded.fingerprint,note=excluded.note;
end $$;

create function save_import_headers(job_id uuid,token uuid,column_headers jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,itams as $$
declare job import_jobs := owned_job(job_id,token,'parse');
begin
  update import_batches set headers=column_headers,state='uploaded',updated_at=now() where id=job.batch_id;
  update import_jobs set completed_at=now() where id=job.id;
end $$;

create function finish_preview(job_id uuid,token uuid) returns void
language plpgsql security definer set search_path=pg_catalog,itams as $$
declare job import_jobs := owned_job(job_id,token,'parse'); b import_batches;
begin
  select * into b from import_batches where id=job.batch_id for update;
  with duplicate_codes as (
    select normalize_code(normalized->>'code') code from import_records where batch_id=b.id and normalized->>'code' is not null
    group by 1 having count(*)>1
  ), matches as (
    select r.id,a.id target,a.version,coalesce(case when b.source='accounting' then f.version else t.version end,0) domain_version,
      case
        when exists(select from import_records old join import_batches ob on ob.id=old.batch_id
          where old.fingerprint=r.fingerprint and old.state='applied' and ob.source=b.source) then 'duplicate'
        when r.note is not null then 'invalid'
        when dup.code is not null then 'duplicate'
        when a.id is not null and (a.archived_at is not null or
          (a.serial is not null and r.normalized->>'serial' is not null and lower(a.serial)<>lower(r.normalized->>'serial')) or
          (a.brand is not null and r.normalized->>'brand' is not null and lower(a.brand)<>lower(r.normalized->>'brand')))
          then 'conflict'
        when a.id is not null and (
          (b.source='accounting' and f.asset_id is not null and exists(select from jsonb_each(r.normalized->'domain') e
            where to_jsonb(f)->e.key is not null and to_jsonb(f)->e.key<>'null' and to_jsonb(f)->>e.key<>e.value#>>'{}'))
          or (b.source='technical' and t.asset_id is not null and exists(select from jsonb_each(r.normalized->'domain') e
            where to_jsonb(t)->e.key is not null and to_jsonb(t)->e.key<>'null' and to_jsonb(t)->>e.key<>e.value#>>'{}'))
          or (r.normalized ? 'balance' and exists(select from financial_balances bal where bal.asset_id=a.id
            and bal.as_of=(r.normalized->'balance'->>'as_of')::date))
          or (r.normalized->>'name' is not null and lower(r.normalized->>'name')<>lower(a.name))
          or (r.normalized->>'model' is not null and a.model is not null and lower(r.normalized->>'model')<>lower(a.model))
          or (r.normalized->>'category_id' is not null and r.normalized->>'category_id'<>a.category_id::text)
          or (r.normalized->>'department_id' is not null and r.normalized->>'department_id'<>a.department_id::text)
          or (b.source='technical' and r.normalized ? 'placement' and exists(
            select from asset_assignments x where x.asset_id=a.id and x.ended_at is null and
              (x.location_id is distinct from (r.normalized->'placement'->>'location_id')::uuid or
               x.employee_id is distinct from (r.normalized->'placement'->>'employee_id')::uuid)))
        ) then 'conflict'
        when a.id is not null then 'matched'
        when r.normalized->>'serial' is not null and exists(select from assets candidate
          where lower(candidate.serial)=lower(r.normalized->>'serial')
            and (r.normalized->>'brand' is null or lower(candidate.brand)=lower(r.normalized->>'brand'))) then 'conflict'
        when r.normalized->>'code' is null then 'missing_identifier'
        else b.source||'_only' end classification
    from import_records r left join duplicate_codes dup on dup.code=normalize_code(r.normalized->>'code')
    left join asset_codes c on c.normalized=normalize_code(r.normalized->>'code')
    left join assets a on a.id=c.asset_id
    left join asset_financial_details f on f.asset_id=a.id left join asset_technical_details t on t.asset_id=a.id
    where r.batch_id=b.id
  )
  update import_records r set classification=m.classification,asset_id=m.target,asset_version=m.version,
    domain_version=m.domain_version,decision=case
      when m.classification='matched' then 'apply'
      when m.classification in ('accounting_only','technical_only') and r.normalized ?& array['name','department_id','category_id']
        then 'create' else 'review' end
    from matches m where r.id=m.id;
  insert into reconciliation_issues(record_id,kind,details) select id,classification,note from import_records
    where batch_id=b.id and decision='review' on conflict(record_id) do nothing;
  update import_batches set state='review',updated_at=now() where id=b.id;
  update import_jobs set completed_at=now() where id=job.id;
end $$;

create function apply_import(job_id uuid,token uuid,chunk_size integer) returns integer
language plpgsql security definer set search_path=pg_catalog,itams as $$
declare
  job import_jobs := owned_job(job_id,token,'apply'); b import_batches; r import_records; a assets;
  owner_user users; admin_user users; domain jsonb; finance asset_financial_details; technical asset_technical_details;
  count_applied integer := 0; error_code text; error_message text; new_asset_id uuid;
  placement jsonb; placement_input jsonb; current_placement asset_assignments;
begin
  select * into b from import_batches where id=job.batch_id for update;
  select * into owner_user from users where id=b.approved_by and active;
  select * into admin_user from users where id=b.confirmed_by and active;
  if owner_user.id is null or admin_user.id is null
    or not exists(select from user_roles where user_id=owner_user.id and role_id=b.source)
    or not exists(select from user_roles where user_id=admin_user.id and role_id='admin') then
    update import_batches set state='review',approved_by=null,confirmed_by=null,error='Approval access changed. Approve again.' where id=b.id;
    update import_jobs set completed_at=now() where id=job.id;
    return 0;
  end if;
  perform set_config('itams.subject',owner_user.auth_subject::text,true);
  perform set_config('itams.aal','aal2',true);
  perform set_config('itams.request',job.id::text,true);
  for r in select * from import_records where batch_id=b.id and state='pending'
    order by row_number limit least(greatest(chunk_size,1),50) for update loop
    count_applied := count_applied+1;
    begin
      if r.decision in ('skip','defer') then
        update import_records set state=case when r.decision='skip' then 'skipped' else 'deferred' end where id=r.id;
        continue;
      end if;
      perform assert_valid(r.decision in ('create','apply'),'An import decision is required');
      perform pg_advisory_xact_lock(hashtextextended(b.source||r.fingerprint,1));
      if exists(select from import_records old join import_batches ob on ob.id=old.batch_id
        where old.fingerprint=r.fingerprint and old.state='applied' and ob.source=b.source) then
        update import_records set state='skipped',note='Previously applied source row' where id=r.id;
        continue;
      end if;
      if r.decision='create' then
        if r.normalized->>'code' is null then perform assert_valid(r.reason is not null,'Legacy intake requires a reason'); end if;
        new_asset_id := register_asset(r.normalized||jsonb_build_object('reason',r.reason),true);
        select * into a from assets where id=new_asset_id;
        -- A new row has no domain data yet.
        domain := (r.normalized->'domain')||jsonb_build_object('version',0);
      else
        select * into a from assets where id=r.asset_id and archived_at is null for update;
        perform assert_valid(found,'Target asset is unavailable');
        perform assert_version(a.version,r.asset_version);
        if b.source='accounting' then
          select * into finance from asset_financial_details where asset_id=a.id;
          perform assert_version(coalesce(finance.version,0),r.domain_version);
          domain := coalesce(to_jsonb(finance),'{}')||(r.normalized->'domain')||jsonb_build_object('version',coalesce(finance.version,0));
        else
          select * into technical from asset_technical_details where asset_id=a.id;
          perform assert_version(coalesce(technical.version,0),r.domain_version);
          domain := coalesce(to_jsonb(technical),'{}')||(r.normalized->'domain')||jsonb_build_object('version',coalesce(technical.version,0));
        end if;
      end if;
      if b.source='accounting' then
        if r.normalized->'domain'<>'{}' or r.normalized ? 'balance' then perform edit_finance(a,domain); end if;
        if r.normalized ? 'balance' then perform add_balance(a,r.normalized->'balance',r.id); end if;
      else
        if r.normalized->'domain'<>'{}' then perform edit_technical(a,domain); end if;
        if r.normalized ? 'placement' then
          placement := r.normalized->'placement';
          select * into current_placement from asset_assignments where asset_id=a.id and ended_at is null;
          if current_placement.location_id is distinct from (placement->>'location_id')::uuid or
            current_placement.employee_id is distinct from (placement->>'employee_id')::uuid then
            placement_input := placement||jsonb_build_object('department_id',
              coalesce(r.normalized->>'department_id',a.department_id::text),'version',a.version,'reason','Approved legacy placement');
            if a.lifecycle='registered' then
              perform move_asset(a,placement_input||jsonb_build_object('movement','stock','employee_id',null));
              select * into a from assets where id=a.id;
              placement_input := placement_input||jsonb_build_object('version',a.version);
            elsif a.lifecycle='inventory' and placement->>'employee_id' is null then
              perform move_asset(a,placement_input||jsonb_build_object('movement','stock'));
            elsif a.lifecycle='deployed' and placement->>'employee_id' is null then
              perform move_asset(a,placement_input||jsonb_build_object('movement','return'));
            end if;
            if placement->>'employee_id' is not null then
              perform move_asset(a,placement_input||jsonb_build_object('movement','assign'));
            end if;
          end if;
        end if;
      end if;
      update import_records set state='applied',asset_id=a.id,note=null where id=r.id;
      perform audit_event('import.row_applied',r.id,a.id,a.department_id,'shared',null,jsonb_build_object('batch_id',b.id));
    exception when invalid_parameter_value or serialization_failure or integrity_constraint_violation
      or data_exception or insufficient_privilege then
      get stacked diagnostics error_code=returned_sqlstate,error_message=message_text;
      if error_code not in ('22023','40001') then error_message := 'The row conflicts with a current identifier, reference, or field constraint.'; end if;
      update import_records set state='failed',decision='review',note=error_message where id=r.id;
      insert into reconciliation_issues(record_id,kind,details) values(r.id,'conflict',error_message)
        on conflict(record_id) do update set kind='conflict',details=excluded.details,resolution=null,resolved_at=null,resolved_by=null;
    end;
  end loop;
  if not exists(select from import_records where batch_id=b.id and state='pending') then
    update import_batches set state=case when exists(select from import_records where batch_id=b.id and state='failed')
      then 'review' else 'complete' end,updated_at=now() where id=b.id;
    update import_jobs set completed_at=now() where id=job.id;
    perform audit_event('import.apply_finished',b.id,null,null,'imports',null,jsonb_build_object('batch_id',b.id));
    return 0;
  end if;
  return count_applied;
end $$;

create function release_import(job_id uuid,token uuid,error_message text default null,retry boolean default true) returns void
language plpgsql security definer set search_path=pg_catalog,itams as $$
declare job import_jobs;
begin
  select * into job from import_jobs where id=job_id and lease=token and completed_at is null for update;
  if not found then return; end if;
  if error_message is not null and (not retry or job.attempts>=3) then
    update import_jobs set completed_at=now() where id=job.id;
    update import_batches set state=case when job.stage='parse' then 'failed' else 'review' end,
      error=error_message,updated_at=now() where id=job.batch_id;
  else
    update import_jobs set lease=null,lease_until=case when error_message is not null then now()+interval '2 minutes' else null end,
      attempts=case when error_message is null then 0 else attempts end where id=job.id;
  end if;
end $$;

create function reconciliation_count() returns bigint language sql stable security definer
set search_path=pg_catalog,itams as $$
  select count(*) from reconciliation_issues i join import_records r on r.id=i.record_id
  where i.resolved_at is null and import_visible(r.batch_id)
$$;
create function import_counts(batch uuid) returns table(row_count integer,pending integer,applied integer,failed integer,
  deferred integer,skipped integer,open_issues integer) language sql stable security definer
set search_path=pg_catalog,itams as $$
  select count(*)::int,count(*) filter(where state='pending')::int,count(*) filter(where state='applied')::int,
    count(*) filter(where state='failed')::int,count(*) filter(where state='deferred')::int,
    count(*) filter(where state='skipped')::int,count(*) filter(where decision='review' and state in ('pending','failed'))::int
  from import_records where batch_id=batch and import_visible(batch)
$$;
revoke execute on all functions in schema itams from public;
grant execute on function import_visible(uuid),import_command(text,jsonb),reconciliation_count(),import_counts(uuid) to itams_app;
grant execute on function claim_import(),import_reference_data(uuid,uuid),stage_import(uuid,uuid,jsonb),
  finish_preview(uuid,uuid),apply_import(uuid,uuid,integer),release_import(uuid,uuid,text,boolean),save_import_headers(uuid,uuid,jsonb) to itams_worker;
reset search_path;
