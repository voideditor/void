-- One schema, void_private, for all that only the database and our own server touch. It takes the place of void_access,
-- void_plan_private, void_chat_private and private. What the app and the site call stays in public, the one schema of ours
-- the Data API serves.
set local lock_timeout = '2s';
-- Waits for the API requests under way, and holds new ones until this is done (20261226010000_api_door.sql).
select pg_advisory_xact_lock(hashtextextended('void:api:door', 0));

create schema if not exists void_private;
revoke all on schema void_private from public, anon, authenticated, service_role;
-- Only lets them in: each table and function keeps the grants it had, and none relied on its schema being shut.
grant usage on schema void_private to anon, authenticated, service_role;

-- Per-project GitHub instructions, gone from the app since 0.2.51, where 20261220123000 hasn't run. Its column stays: older
-- versions still read it.
drop function if exists public.set_project_git_instruction(uuid, jsonb);
drop function if exists void_git_private.set_project_git_instruction(uuid, jsonb);
drop schema if exists void_git_private;

do $$
declare
  thing record;
  old constant text := '\m(void_access|void_plan_private|void_chat_private|private)\.';
begin
  -- Grants, policies, triggers and foreign keys go by the thing itself, so they follow it here.
  for thing in select c.oid::regclass::text as name, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('void_access', 'void_plan_private', 'void_chat_private', 'private') and c.relkind in ('r', 'v') loop
    execute format('alter %s %s set schema void_private', case thing.relkind when 'v' then 'view' else 'table' end, thing.name);
  end loop;
  for thing in select p.oid::regprocedure::text as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('void_access', 'void_plan_private', 'void_chat_private', 'private') loop
    execute format('alter function %s set schema void_private', thing.name);
  end loop;
  -- A function's body goes by name, so each that has an old one is written again with the new.
  for thing in select pg_get_functiondef(p.oid) as definition from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'void_private') and p.prokind = 'f' and p.prosrc ~ old loop
    execute regexp_replace(thing.definition, old, 'void_private.', 'g');
  end loop;
end;
$$;

-- The API calls this check by the name it knows, until it reads its settings again. So the old name answers until
-- 20261226010200_retire_void_access.sql.
create function void_access.check_api_request() returns void
language sql security invoker set search_path = '' as $$ select void_private.check_api_request() $$;
revoke all on function void_access.check_api_request() from public;
grant execute on function void_access.check_api_request() to anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'void_private.check_api_request';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';

drop schema void_plan_private;
drop schema void_chat_private;
drop schema private;
