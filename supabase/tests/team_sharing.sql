-- Run as the migration role on a database with two users, after migrations/20261221120000_team_sharing.sql.
-- A new team starts with sharing off: nothing of its work goes up, there's no invite link, and nobody new joins. Only its
-- owners turn it on or off. On, projects and sessions go up and the link joins; off again, a session can't be changed, but
-- its maker can still take it down. Every fixture rolls back: the checks run in an inner block that's undone on purpose,
-- so no transaction is left open.
do $$
declare
  users uuid[] := array(select id from auth.users limit 2);
  team uuid := gen_random_uuid();
  token text := md5(gen_random_uuid()::text);
  project uuid;
  task uuid := gen_random_uuid();
  joined text;
  n int;
begin
  if cardinality(users) < 2 then raise exception 'Two accounts required'; end if;
  if has_function_privilege('anon', 'public.set_team_sharing(uuid,boolean)', 'execute') then raise exception 'Anon can turn sharing on'; end if;
  begin
    insert into public.orgs (id, name, created_by) values (team, 'Sharing test', users[1]);
    insert into public.org_members (org_id, user_id, role) values (team, users[1], 'owner');
    insert into public.org_invites (org_id, token, created_by) values (team, token, users[1]);
    if (select o.sharing from public.orgs o where o.id = team) then raise exception 'A new team starts sharing'; end if;
    perform set_config('role', 'authenticated', true);

    -- Off: no project goes up, there's no link, nobody new joins, and someone outside can't turn it on.
    perform set_config('request.jwt.claim.sub', users[1]::text, true);
    begin
      insert into public.projects (org_id, name, repo) values (team, 'Sharing test', 'github.com/void-test/sharing-test');
      raise exception 'Project added while off';
    exception when insufficient_privilege then null;
    end;
    begin
      perform public.invite_link(team);
      raise exception 'Link made while off';
    exception when insufficient_privilege then null;
    end;
    perform set_config('request.jwt.claim.sub', users[2]::text, true);
    if public.invite_team_name(token) is not null then raise exception 'Link shows its team while off'; end if;
    begin
      perform * from public.accept_invite(token);
      raise exception 'Joined while off';
    exception when others then
      if sqlerrm not like 'That team isn’t sharing right now%' then raise; end if;
    end;
    begin
      perform public.set_team_sharing(team, true);
      raise exception 'Outsider turned it on';
    exception when insufficient_privilege then null;
    end;

    -- Its owner turns it on: a project and a session go up, and the link joins.
    perform set_config('request.jwt.claim.sub', users[1]::text, true);
    if public.set_team_sharing(team, true) is not true then raise exception 'On not returned'; end if;
    insert into public.projects (org_id, name, repo) values (team, 'Sharing test', 'github.com/void-test/sharing-test') returning id into project;
    insert into public.tasks (id, project_id, org_id, title) values (task, project, team, 'Sharing test');
    if public.invite_link(team) is null then raise exception 'No link while on'; end if;
    perform set_config('request.jwt.claim.sub', users[2]::text, true);
    if public.invite_team_name(token) is distinct from 'Sharing test' then raise exception 'Link hides its team while on'; end if;
    select org_name into joined from public.accept_invite(token);
    if joined is distinct from 'Sharing test' then raise exception 'Link refused while on'; end if;

    -- A member who isn't an owner can't turn it off.
    begin
      perform public.set_team_sharing(team, false);
      raise exception 'Member turned it off';
    exception when insufficient_privilege then null;
    end;

    -- Off again: the session can't change, but its maker can take it down.
    perform set_config('request.jwt.claim.sub', users[1]::text, true);
    if public.set_team_sharing(team, false) is not false then raise exception 'Off not returned'; end if;
    begin
      update public.tasks set title = 'Changed' where id = task;
      get diagnostics n = row_count;
      if n > 0 then raise exception 'Session changed while off'; end if;
    exception when insufficient_privilege then null;
    end;
    delete from public.tasks where id = task;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'Session not taken down while off'; end if;

    raise exception 'team_sharing: undo';
  exception when others then
    if sqlerrm <> 'team_sharing: undo' then raise; end if;
  end;
end;
$$;
select 'team_sharing: all checks passed, nothing kept' as result;
