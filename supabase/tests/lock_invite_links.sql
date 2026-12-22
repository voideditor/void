-- Run as the migration role on a database with two users, after migrations/20261221001800_lock_invite_links.sql.
-- A team's owners lock and unlock its invite link. Locked, the link shows no team and nobody new joins with it, though
-- someone already in can still open it. Nobody else locks or unlocks it, and unlocked, the same link works again.
-- Every fixture rolls back: the checks run in an inner block that's undone on purpose, so no transaction is left open.
do $$
declare
  users uuid[] := array(select id from auth.users limit 2);
  team uuid := gen_random_uuid();
  token text := md5(gen_random_uuid()::text);
  joined text;
begin
  if cardinality(users) < 2 then raise exception 'Two accounts required'; end if;
  if has_function_privilege('anon', 'public.lock_invite(uuid,boolean)', 'execute') then raise exception 'Anon can lock'; end if;
  begin
    insert into public.orgs (id, name, created_by, sharing) values (team, 'Lock test', users[1], true);
    insert into public.org_members (org_id, user_id, role) values (team, users[1], 'owner');
    insert into public.org_invites (org_id, token, created_by) values (team, token, users[1]);
    perform set_config('role', 'authenticated', true);

    -- Its owner locks it: the link shows no team, and someone new can't join with it or unlock it.
    perform set_config('request.jwt.claim.sub', users[1]::text, true);
    if public.lock_invite(team, true) is not true then raise exception 'Lock not returned'; end if;
    perform set_config('request.jwt.claim.sub', users[2]::text, true);
    if public.invite_team_name(token) is not null then raise exception 'Locked link shows its team'; end if;
    begin
      perform * from public.accept_invite(token);
      raise exception 'Locked link joined';
    exception when others then
      if sqlerrm not like 'That invite link is locked%' then raise; end if;
    end;
    begin
      perform public.lock_invite(team, false);
      raise exception 'Outsider unlocked';
    exception when insufficient_privilege then null;
    end;

    -- Unlocked by its owner: the same link shows the team and joins.
    perform set_config('request.jwt.claim.sub', users[1]::text, true);
    if public.lock_invite(team, false) is not false then raise exception 'Unlock not returned'; end if;
    perform set_config('request.jwt.claim.sub', users[2]::text, true);
    if public.invite_team_name(token) is distinct from 'Lock test' then raise exception 'Unlocked link hides its team'; end if;
    select org_name into joined from public.accept_invite(token);
    if joined is distinct from 'Lock test' then raise exception 'Unlocked link refused'; end if;

    -- A member who isn't an owner can't lock it; locked again, someone already in still opens it.
    begin
      perform public.lock_invite(team, true);
      raise exception 'Member locked';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claim.sub', users[1]::text, true);
    perform public.lock_invite(team, true);
    perform set_config('request.jwt.claim.sub', users[2]::text, true);
    select org_name into joined from public.accept_invite(token);
    if joined is distinct from 'Lock test' then raise exception 'Locked link refused someone already in'; end if;

    raise exception 'lock_invite_links: undo';
  exception when others then
    if sqlerrm <> 'lock_invite_links: undo' then raise; end if;
  end;
end;
$$;
select 'lock_invite_links: all checks passed, nothing kept' as result;
