-- Local migration-role fixtures. Advance only the synthetic teams' clocks.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  reader_id uuid := gen_random_uuid();
  team uuid;
  small_team uuid;
  solo uuid;
  invitation text;
  other_invite text;
  batch record;
  started timestamptz;
  summary jsonb;
  state jsonb;
  attempt uuid;
  session_id text := 'cs_' || gen_random_uuid();
  customer text := 'cus_' || gen_random_uuid();
  sub text := 'sub_' || gen_random_uuid();
begin
  if exists (select from unnest(array['anon','authenticated','service_role']) caller
      where has_table_privilege(caller,'void_plan_private.team_trials','select,insert,update,delete,truncate,trigger,references')
        or has_column_privilege(caller,'void_plan_private.team_trials','started_at','update')
        or has_column_privilege(caller,'void_plan_private.team_trials','upgraded','update')
        or has_function_privilege(caller,'void_plan_private.has_two_senders(uuid)','execute')
        or has_function_privilege(caller,'void_plan_private.start_team_trial()','execute')
        or has_function_privilege(caller,'void_plan_private.consume_team_trial()','execute')
        or has_function_privilege(caller,'void_plan_private.free_sends_left(uuid)','execute')
        or has_function_privilege(caller,'void_plan_private.remaining_sends(uuid)','execute'))
    or not (select relrowsecurity from pg_class where oid = 'void_plan_private.team_trials'::regclass) then
    raise exception 'Unexpected trial permissions'; end if;

  insert into auth.users (id) values (owner_id),(peer_id),(reader_id);
  select id into strict team from public.orgs where created_by = owner_id;
  select id into strict small_team from public.orgs where created_by = peer_id;
  select id into strict solo from public.orgs where created_by = reader_id;
  update public.orgs set sharing = true where id in (team, small_team, solo);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  other_invite := public.invite_link(small_team);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.accept_invite(other_invite);
  invitation := public.invite_link(team);
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  perform public.accept_invite(invitation);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  select * into strict batch from public.reserve_team_messages(team,array(select 'solo-'||i from generate_series(1,100)i));
  if batch.accepted <> 100 or batch.seats <> 0 then raise exception 'Solo sender limited'; end if;
  reset role;
  if exists (select from void_plan_private.team_trials where org_id = team) then
    raise exception 'A reader or solo usage started a trial'; end if;
  set local role service_role;
  if not (public.billing_teams(owner_id)->0) @> '{"trialEndsAt":null,"freeMessagesLeft":null}' then
    raise exception 'Solo account shown a countdown'; end if;

  -- The entire first batch from a second sender qualifies, regardless of past solo usage.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  begin
    perform public.reserve_team_message(team,'rolled-back');
    raise sqlstate 'T0001' using message = 'Roll back the first attempt';
  exception when sqlstate 'T0001' then null; end;
  reset role;
  if exists (select from void_plan_private.team_trials where org_id = team) then
    raise exception 'Rolled back send started the trial'; end if;
  set local role authenticated;
  select * into strict batch from public.reserve_team_messages(team,array(select 'peer-'||i from generate_series(1,100)i));
  if batch.accepted <> 100 or batch.seats <> 0 then raise exception 'Second sender batch truncated'; end if;
  reset role;
  select started_at into strict started from void_plan_private.team_trials where org_id = team;
  if started not between now() and clock_timestamp() then raise exception 'Unexpected trial start'; end if;
  set local role service_role;
  summary := public.billing_teams(owner_id)->0;
  if (summary->>'trialEndsAt')::timestamptz is distinct from started + interval '168 hours'
    or summary->'freeMessagesLeft' is distinct from 'null'::jsonb then
    raise exception 'Wrong trial metadata %',summary; end if;
  state := public.billing_checkout(team,owner_id);
  if not public.billing_apply(team,(state->>'attempt_id')::uuid,0,null,null,null,'ended',0) then
    raise exception 'Checkout did not expire'; end if;
  if (public.billing_teams(owner_id)->0) is distinct from summary then
    raise exception 'Abandoning checkout spent the trial'; end if;

  reset role;
  update void_plan_private.team_trials set started_at = now() - interval '167 hours 59 minutes'
    where org_id = team returning started_at into strict started;
  set local role authenticated;
  select * into strict batch from public.reserve_team_messages(team,array['peer-1','peer-101']);
  if batch.accepted <> 2 or batch.seats <> 0 then raise exception 'Trial ended early'; end if;
  perform public.leave_org(team);
  begin
    perform public.team_sync_limit(team);
    raise exception 'Former member could read trial access';
  exception when insufficient_privilege then null; end;
  reset role;
  if (select started_at from void_plan_private.team_trials where org_id = team) is distinct from started
    or (select count(*) from void_plan_private.team_sends where org_id = team) <> 201 then
    raise exception 'Retry, new send or departure changed trial history'; end if;

  -- At exactly 168 hours, the original sends still count. Rejoining and a
  -- third person joining cannot restart the trial or reset the allowance.
  update void_plan_private.team_trials set started_at = now() - interval '168 hours'
    where org_id = team returning started_at into strict started;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if public.team_sync_limit(team) <> 0 or public.reserve_team_message(team,'solo-after-expiry') <> 0 then
    raise exception 'A one-person team was asked to upgrade'; end if;
  set local role service_role;
  if not (public.billing_teams(owner_id)->0) @> '{"seats":1,"trialEndsAt":null,"freeMessagesLeft":null}' then
    raise exception 'Incorrect solo usage summary'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  perform public.accept_invite(invitation);
  select * into strict batch from public.reserve_team_messages(team,array['peer-101','peer-102']);
  if batch.accepted <> 1 or batch.seats <> 2 then raise exception 'Lost retry or new send admitted'; end if;
  perform set_config('request.jwt.claim.sub',reader_id::text,true);
  perform public.accept_invite(invitation);
  if public.reserve_team_message(team,'reader') <> 3 then raise exception 'New member restarted trial'; end if;
  reset role;
  if (select started_at from void_plan_private.team_trials where org_id = team) is distinct from started then
    raise exception 'Trial start moved after expiry'; end if;
  set local role service_role;
  if not (public.billing_teams(owner_id)->0) @> '{"trialEndsAt":null,"freeMessagesLeft":0}' then
    raise exception 'Exhausted trial status missing'; end if;

  -- A paid upgrade consumes a trial. A later downgrade keeps the remaining
  -- lifetime grants, including sends made before the upgrade.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  perform public.reserve_team_messages(small_team,array['a','b']);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  if public.reserve_team_message(small_team,'c') <> 0 then raise exception 'Independent trial blocked'; end if;
  set local role service_role;
  if public.billing_teams(peer_id)->0->>'trialEndsAt' is null then raise exception 'Missing second trial'; end if;
  state := public.billing_checkout(small_team,peer_id);
  attempt := (state->>'attempt_id')::uuid;
  if not public.billing_apply(small_team,attempt,0,session_id,customer,sub,'active',1) then
    raise exception 'Could not activate paid grant'; end if;
  if not (public.billing_teams(peer_id)->0) @> '{"status":"active","trialEndsAt":null,"freeMessagesLeft":null}' then
    raise exception 'Paid team shown a trial'; end if;
  if not public.billing_apply(small_team,attempt,1,session_id,customer,sub,'attention',1) then
    raise exception 'Could not record payment lapse'; end if;
  if not (public.billing_teams(peer_id)->0) @> '{"status":"attention","trialEndsAt":null,"freeMessagesLeft":null}' then
    raise exception 'Payment lapse shown a trial'; end if;
  if not public.billing_apply(small_team,attempt,2,session_id,customer,sub,'ended',0) then
    raise exception 'Could not end paid grant'; end if;
  if not (public.billing_teams(peer_id)->0) @> '{"status":"free","trialEndsAt":null,"freeMessagesLeft":7}' then
    raise exception 'Downgrade reset usage or restarted the trial'; end if;
  set local role authenticated;
  select * into strict batch from public.reserve_team_messages(small_team,array['c','d','d','e','f','g','h','i','j','k']);
  if batch.accepted <> 9 or batch.seats <> 2 then raise exception 'Wrong grants after expiry %',batch; end if;

  -- A former subscriber working alone can still send beyond ten.
  set local role service_role;
  insert into public.team_subscriptions (org_id,payer_id) values (solo,reader_id);
  delete from public.team_subscriptions where org_id = solo;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',reader_id::text,true);
  select * into strict batch from public.reserve_team_messages(solo,array(select 'after-'||i from generate_series(1,20)i));
  if batch.accepted <> 20 or batch.seats <> 0 then raise exception 'Former subscriber blocked solo'; end if;
  invitation := public.invite_link(solo);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.accept_invite(invitation);
  select * into strict batch from public.reserve_team_messages(solo,array['collaborator','again']);
  if batch.accepted <> 1 or batch.seats <> 2 then raise exception 'A downgrade earned a new trial'; end if;
  set local role service_role;
  if not (public.billing_teams(reader_id)->0) @> '{"trialEndsAt":null,"freeMessagesLeft":0}' then
    raise exception 'Former solo subscriber shown a new trial'; end if;
end;
$$;
select 'Team trials passed' as result;
rollback;
