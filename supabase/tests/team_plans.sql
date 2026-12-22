-- Run as the migration role. New accounts and all their teams roll back.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  third_id uuid := gen_random_uuid();
  team uuid;
  second uuid;
  invite text;
  other_invite text;
  account_id uuid;
  made integer;
  last_team uuid;
begin
  insert into auth.users (id) values (owner_id), (peer_id), (third_id);
  select id into strict team from public.orgs where created_by = owner_id;
  update public.orgs set sharing = true where created_by in (owner_id, peer_id, third_id);
  if has_function_privilege('anon', 'public.reserve_team_message(uuid,text)', 'execute')
    or has_function_privilege('anon', 'void_plan_private.reserve_team_message(uuid,text)', 'execute')
    or has_function_privilege('anon', 'void_access.create_team(text)', 'execute')
    or to_regprocedure('void_plan_private.create_team(text)') is not null
    or has_table_privilege('authenticated', 'void_plan_private.team_sends', 'select,insert,update,delete')
    or has_table_privilege('authenticated', 'public.team_subscriptions', 'select,insert,update,delete') then
    raise exception 'Unexpected client access to team plans';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', peer_id::text, true);
  begin
    perform public.reserve_team_message(team, 'outsider');
    raise exception 'Outsider reserved a message';
  exception when insufficient_privilege then null; end;
  other_invite := public.invite_link((select id from public.orgs where created_by = peer_id));
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.accept_invite(other_invite);
  second := public.create_team('Second');
  perform public.set_team_sharing(second, true);

  invite := public.invite_link(team);
  other_invite := public.invite_link(second);
  perform set_config('request.jwt.claim.sub', peer_id::text, true);
  perform public.accept_invite(invite);
  perform public.accept_invite(other_invite);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  for i in 1..8 loop
    if public.reserve_team_message(team, 'task-a-' || i) is distinct from 0 then
      raise exception 'Owner blocked early';
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub', peer_id::text, true);
  if public.reserve_team_message(team, 'task-b') is distinct from 0
    or public.reserve_team_message(team, 'task-b') is distinct from 0 then
    raise exception 'Ninth send or retry blocked';
  end if;
  if public.reserve_team_message(team, 'task-c') is distinct from 0 then
    raise exception 'Tenth send blocked';
  end if;
  reset role;
  update void_plan_private.team_trials set started_at = now() - interval '169 hours' where org_id = team;
  if not found then raise exception 'Legacy RPC did not start the trial'; end if;
  set local role authenticated;
  if public.reserve_team_message(team, 'blocked') is distinct from 2
    or public.reserve_team_message(team, 'task-c') is distinct from 0 then
    raise exception 'Wrong seat count or accepted message could not retry';
  end if;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  if public.reserve_team_message(team, 'task-c') is distinct from 2 then
    raise exception 'Another sender reused a message ID';
  end if;
  perform set_config('request.jwt.claim.sub', third_id::text, true);
  perform public.accept_invite(invite);
  if public.reserve_team_message(team, 'never-sent') is distinct from 3 then
    raise exception 'New member bypassed block or price ignored their seat';
  end if;
  other_invite := public.invite_link((select id from public.orgs where created_by = third_id));

  -- Team limits are independent. One sender stays free, even with a teammate present.
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  for i in 1..12 loop
    if public.reserve_team_message(second, 'solo-' || i) is distinct from 0 then
      raise exception 'Solo sender blocked';
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub', peer_id::text, true);
  if public.reserve_team_message(second, 'first-peer') is distinct from 0 then
    raise exception 'First send by second person blocked';
  end if;
  if public.reserve_team_message(second, 'second-peer') is distinct from 0 then
    raise exception 'Legacy client blocked during trial';
  end if;
  reset role;
  update void_plan_private.team_trials set started_at = now() - interval '169 hours' where org_id = second;
  set local role authenticated;
  if public.reserve_team_message(second, 'after-trial') is distinct from 2 then
    raise exception 'Legacy client bypassed expired trial';
  end if;

  reset role;
  if not exists (select from pg_trigger where tgrelid='void_plan_private.team_sends'::regclass
      and tgname='meter_inserts' and tgenabled='O') then raise exception 'Reservation meter missing'; end if;
  if (select count(*) from void_plan_private.team_sends where org_id = team) <> 10 then
    raise exception 'Retry or rejected message changed usage';
  end if;
  set local role service_role;
  insert into public.team_subscriptions (org_id, payer_id) values (team, owner_id);
  set local role authenticated;
  if public.reserve_team_message(team, 'blocked') is distinct from 0
    or public.reserve_team_message(second, 'still-free') is distinct from 2 then
    raise exception 'Subscription did not apply to exactly one team';
  end if;
  -- The payer and a free account have the same limit. Both already joined
  -- other teams and started with one team created by signup.
  foreach account_id in array array[owner_id, peer_id] loop
    perform set_config('request.jwt.claim.sub', account_id::text, true);
    select count(*) into made from public.orgs where created_by = account_id;
    for i in (made + 1)..20 loop
      if i = 12 then
        -- Signup has no user JWT. The next ten creations use today's budget.
        begin
          perform public.create_team('Eleventh today');
          raise exception 'Daily creation guardrail bypassed';
        exception when sqlstate 'PT429' then null; end;
        reset role;
        update void_access.usage_windows set started = started - interval '1 day'
          where subject = account_id and scope in ('daily orgs creation','daily org_members creation');
        set local role authenticated;
      end if;
      last_team := public.create_team('Team ' || i);
    end loop;
    begin
      perform public.create_team('Over limit');
      raise exception 'Account exceeded 20 teams';
    exception when sqlstate 'PT409' then
      if sqlerrm <> 'You can create up to 20 teams.' then raise; end if;
    end;
    if not exists (select from public.accept_invite(other_invite)) then
      raise exception 'Account at the creation limit could not join another team'; end if;
    perform public.delete_org(last_team);
    perform public.create_team('Replacement');
    if (select count(*) from public.orgs where created_by = account_id) <> 20
      or (select count(*) from public.my_orgs()) <= 20 then
      raise exception 'Wrong team count after replacing a team'; end if;
  end loop;
end;
$$;
select 'Team plans passed' as result;
rollback;
