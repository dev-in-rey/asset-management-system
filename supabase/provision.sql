-- Run through psql against the intended project as the migration owner.
-- Set these psql variables through a protected CI connection or use interactive \password after role creation.
-- Requires app_login, worker_login, first_admin_subject, first_admin_email, and first_admin_name.
-- Set passwords with \password after this transaction. No passwords belong in repository files.
begin;
create role :"app_login" login inherit nobypassrls;
create role :"worker_login" login inherit nobypassrls;
grant itams_app to :"app_login";
grant itams_worker to :"worker_login";

insert into itams.users(auth_subject,email,name,active)
values (:'first_admin_subject'::uuid,lower(:'first_admin_email'),:'first_admin_name',true)
on conflict(auth_subject) do update set active=true;

insert into itams.user_roles(user_id,role_id)
select id,'admin' from itams.users where auth_subject=:'first_admin_subject'::uuid
on conflict do nothing;
commit;
