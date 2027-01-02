-- So 20261226010100_void_private.sql can rename what every API request uses, without one failing. From its first check to
-- its end, each request now holds a lock that requests share, so none waits for another. A migration that takes the lock
-- for itself waits for the requests under way, and new ones wait for it.
-- Apply this on its own, then leave ten seconds for the requests that began before it.
set local lock_timeout = '2s';
create or replace function void_access.check_api_request() returns void
language plpgsql security invoker set search_path = '' as $$
declare
  who text;
  slots int;
begin
  perform pg_advisory_xact_lock_shared(hashtextextended('void:api:door', 0));
  -- A connection that waited still remembers the old names, until it reads a table.
  perform from pg_catalog.pg_language limit 1;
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
