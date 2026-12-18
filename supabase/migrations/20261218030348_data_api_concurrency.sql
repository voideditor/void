-- GET and HEAD are read-only in PostgREST. Bound outstanding work with nonblocking
-- transaction locks, which also work on the primary in read-only transactions.
-- They release on completion, cancellation or error. These are not requests/minute.
create function void_access.check_api_request() returns void
language plpgsql security invoker set search_path = '' as $$
declare
  who text;
  slots int;
begin
  if current_user not in ('anon', 'authenticated') or current_setting('request.method', true) = 'DELETE' then return; end if;
  if current_user = 'authenticated' then
    who := auth.uid()::text;
    if who is null then raise insufficient_privilege using message = 'Please sign in again.'; end if;
    slots := 8;
  else
    who := 'anon';
    slots := 4;
  end if;
  for slot in 1..slots loop
    if pg_try_advisory_xact_lock(hashtextextended('void:api:' || who, slot)) then return; end if;
  end loop;
  raise sqlstate 'PT429' using message = 'Too many simultaneous requests. Try again in a few seconds.', detail = '3';
end;
$$;

grant usage on schema void_access to service_role;
revoke all on function void_access.check_api_request() from public;
grant execute on function void_access.check_api_request() to anon, authenticated, service_role;

-- Don't replace an existing API hook if another one was configured independently.
do $$
begin
  if exists (
    select from pg_db_role_setting s, unnest(s.setconfig) item
    where s.setrole in (0, 'authenticator'::regrole) and item like 'pgrst.db_pre_request=_%'
  ) then raise exception 'Check the existing Data API pre-request hook before installing this one.'; end if;
end;
$$;
alter role authenticator set pgrst.db_pre_request = 'void_access.check_api_request';
alter role authenticated set statement_timeout = '4s';
alter role anon set statement_timeout = '2s';
notify pgrst, 'reload config';
