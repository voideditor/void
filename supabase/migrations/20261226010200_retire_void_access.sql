-- Once the API calls void_private.check_api_request (its old name's count in pg_stat_statements has stopped): the old name
-- goes, and the check no longer takes the lock 20261226010000_api_door.sql added.
set local lock_timeout = '2s';
create or replace function void_private.check_api_request() returns void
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
drop function void_access.check_api_request();
drop schema void_access;
