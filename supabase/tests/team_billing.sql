-- Run as the migration role in a disposable local database. Provider IDs
-- are synthetic. No changes or test users survive the transaction.
begin;
do $$
declare
  payer uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  guest uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  team uuid;
  manual uuid;
  invitation text;
  state jsonb;
  saved jsonb;
  attempt uuid;
  quote jsonb;
  session_key text := 'cs_' || gen_random_uuid();
  customer text := 'cus_' || gen_random_uuid();
  sub text := 'sub_' || gen_random_uuid();
begin
  if exists (select from pg_proc f where f.pronamespace = 'public'::regnamespace and f.proname like 'billing_%'
      and (has_function_privilege('anon',f.oid,'execute') or has_function_privilege('authenticated',f.oid,'execute')
        or not has_function_privilege('service_role',f.oid,'execute')))
    or exists (select from pg_class c where c.relnamespace = 'void_plan_private'::regnamespace
      and c.relname in ('team_billing','team_requests','billing_state')
      and (has_table_privilege('anon',c.oid,'select,insert,update,delete')
        or has_table_privilege('authenticated',c.oid,'select,insert,update,delete')))
    or has_function_privilege('authenticated','void_plan_private.guard_billed_team()','execute')
    or has_function_privilege('authenticated','void_plan_private.revoke_team_request()','execute')
    or has_function_privilege('authenticated','void_plan_private.lock_billing(uuid)','execute')
    then raise exception 'Unexpected billing permissions'; end if;

  if exists (select from generate_series(1, 101) n where void_plan_private.billing_units(n) <> n - 1) then
    raise exception 'Each team must have one free seat'; end if;

  insert into auth.users (id) values (payer),(peer),(guest),(other);
  select id into strict team from public.orgs where created_by = payer;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',payer::text,true);
  manual := public.create_team('Manual plan');
  perform public.set_team_sharing(team, true);
  invitation := public.invite_link(team);
  begin
    perform public.billing_checkout(team,payer);
    raise exception 'Client called a service RPC';
  exception when insufficient_privilege then null; end;
  set local role service_role;
  insert into public.team_subscriptions (org_id,payer_id) values (manual,payer);
  if not public.billing_teams(payer) @> jsonb_build_array(jsonb_build_object('id',manual,'status','manual'))
    or not public.billing_teams(payer) @> jsonb_build_array(jsonb_build_object('id',team,'status','free','seats',1)) then
    raise exception 'Wrong free or manually billed team'; end if;
  begin
    perform public.billing_checkout(manual,payer);
    raise exception 'Charged a manual plan';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.billing_checkout(team,peer);
    raise exception 'Outsider started checkout';
  exception when insufficient_privilege then null; end;

  begin
    perform public.billing_checkout(team,payer);
    raise exception 'Solo checkout charged the free seat';
  exception when sqlstate 'PT409' then null; end;
  if public.billing_read(team) is not null then raise exception 'Solo checkout reserved a subscription'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  perform public.accept_invite(invitation);
  set local role service_role;
  state := public.billing_checkout(team,payer);
  attempt := (state->>'attempt_id')::uuid;
  if not state @> '{"quantity":1,"status":"checkout","observed_quantity":0,"revision":0}'
    or public.billing_checkout(team,payer) is distinct from state or public.billing_due() ? team::text then
    raise exception 'Duplicate checkout or unexpected initial quantity %', state; end if;
  if not public.billing_apply(team,attempt,0,session_key,null,null,'checkout',0)
    or public.billing_apply(team,attempt,0,session_key,customer,sub,'active',1)
    or public.billing_apply(team,attempt,1,'wrong_session',customer,sub,'active',1) then
    raise exception 'Wrong initial session state'; end if;
  if exists (select from public.team_subscriptions where org_id = team) then
    raise exception 'An open checkout or stale event granted access'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',payer::text,true);
  begin
    perform public.delete_org(team);
    raise exception 'Deleted team in checkout';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  perform public.accept_invite(invitation);
  perform set_config('request.jwt.claim.sub',guest::text,true);
  begin
    perform public.accept_invite(invitation);
    raise exception 'Increased the checkout price';
  exception when sqlstate 'PT409' then null; end;
  set local role service_role;
  begin
    perform public.billing_read(team,peer);
    raise exception 'Member read payer IDs';
  exception when insufficient_privilege then null; end;
  if public.billing_teams(peer) @> jsonb_build_array(jsonb_build_object('id',team)) then
    raise exception 'Non-owner can manage team'; end if;
  state := public.billing_read(team);
  if (state->>'quantity')::int <> 1 or state->>'session_id' <> session_key
    or public.billing_apply(team,attempt,0,session_key,customer,sub,'active',1)
    or not public.billing_apply(team,attempt,(state->>'revision')::int,session_key,customer,sub,'active',1) then
    raise exception 'Unexpected checkout activation %',state; end if;
  if not exists (select from public.team_subscriptions where org_id = team and payer_id = payer) then
    raise exception 'Two-person plan not correctly activated'; end if;
  begin
    perform public.billing_checkout(team,payer);
    raise exception 'Started second active subscription';
  exception when sqlstate 'PT409' then null; end;
  begin
    insert into public.org_members (org_id,user_id) values (team,guest);
    raise exception 'Unapproved paid member added';
  exception when sqlstate 'PT409' then null; end;
  begin
    update public.org_members set role = 'member' where org_id = team and user_id = payer;
    raise exception 'Demoted payer';
  exception when sqlstate 'PT409' then null; end;
  begin
    delete from public.org_members where org_id = team and user_id = payer;
    raise exception 'Removed payer';
  exception when sqlstate 'PT409' then null; end;
  update public.org_members set role = 'owner' where org_id = team and user_id = peer;
  begin
    perform public.billing_read(team,peer);
    raise exception 'Another owner read the payer’s ledger';
  exception when insufficient_privilege then null; end;
  update public.org_members set role = 'member' where org_id = team and user_id = peer;

  set local role authenticated;
  if exists (select from public.accept_invite(invitation)) or exists (select from public.accept_invite(invitation))
    or exists (select from public.orgs where id = team) then
    raise exception 'Request or retry joined before approval'; end if;
  perform set_config('request.jwt.claim.sub',other::text,true);
  perform public.accept_invite(invitation);
  set local role service_role;
  select value into strict quote from jsonb_array_elements(public.billing_teams(payer)) where value->>'id' = team::text;
  if jsonb_array_length(quote->'requests') <> 2 or (quote->>'seats')::int <> 2
    or not (quote->'requests') @> jsonb_build_array(jsonb_build_object('userId',guest)) then
    raise exception 'Wrong approval quote %',quote; end if;
  begin
    perform public.billing_request(team,peer,guest,2,true);
    raise exception 'Nonpayer approved';
  exception when insufficient_privilege then null; end;
  begin
    perform public.billing_request(team,payer,guest,3,true);
    raise exception 'Stale seat quote accepted';
  exception when sqlstate 'PT409' then null; end;
  state := public.billing_request(team,payer,guest,2,true);
  if state is distinct from public.billing_request(team,payer,guest,2,true)
    or state->>'pending_member' is distinct from guest::text or (state->>'quantity')::int <> 2
    or not public.billing_due() ? team::text
    or exists (select from public.org_members where org_id = team and user_id = guest) then
    raise exception 'Seat not reserved exactly once %', state; end if;
  begin
    perform public.billing_request(team,payer,other,2,true);
    raise exception 'Reserved two simultaneous increases';
  exception when sqlstate 'PT409' then null; end;
  if public.billing_request(team,payer,other,2,false) is not null then raise exception 'Decline failed'; end if;
  if not public.billing_apply(team,attempt,(state->>'revision')::int,session_key,customer,sub,'active',1) then
    raise exception 'Could not record prior quantity'; end if;
  if exists (select from public.org_members where org_id = team and user_id = guest) then
    raise exception 'Underpaid join granted'; end if;
  saved := public.billing_read(team,payer);
  if public.billing_apply(team,attempt,(saved->>'revision')::int,session_key,'wrong',sub,'active',2)
    or public.billing_apply(team,attempt,(saved->>'revision')::int,session_key,customer,'wrong','active',2)
    or not public.billing_apply(team,attempt,(saved->>'revision')::int,session_key,customer,sub,'active',2) then
    raise exception 'Wrong paid seat observation'; end if;
  if not exists (select from public.org_members where org_id = team and user_id = guest)
    or public.billing_due() ? team::text then
    raise exception 'Paid join failed'; end if;
  state := public.billing_read(team);
  if not public.billing_apply(team,attempt,(state->>'revision')::int,session_key,customer,sub,'active',1) then
    raise exception 'Underpayment observation failed'; end if;
  state := public.billing_read(team);
  if state->>'status' <> 'attention' or exists (select from public.team_subscriptions where org_id = team) then
    raise exception 'Underpaid subscription kept sync'; end if;
  if not public.billing_apply(team,attempt,(state->>'revision')::int,session_key,customer,sub,'active',2) then
    raise exception 'Payment recovery failed'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',guest::text,true);
  if not exists (select from public.accept_invite(invitation)) then raise exception 'Member retry failed'; end if;
  perform set_config('request.jwt.claim.sub',other::text,true);
  perform public.accept_invite(invitation);
  set local role service_role;
  saved := public.billing_request(team,payer,other,3,true);
  if (saved->>'quantity')::int <> 3 then raise exception 'Fourth member price wrong'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',payer::text,true);
  invitation := public.reset_invite(team);
  set local role service_role;
  state := public.billing_read(team);
  if state->>'pending_member' is not null or (state->>'quantity')::int <> 2
    or public.billing_apply(team,attempt,(saved->>'revision')::int,session_key,customer,sub,'active',3) then
    raise exception 'Stale approval survived invite reset'; end if;
  begin
    perform public.billing_request(team,payer,other,3,true);
    raise exception 'Approved an invalidated request';
  exception when sqlstate 'PT409' then null; end;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',guest::text,true);
  perform public.leave_org(team);
  set local role service_role;
  saved := public.billing_read(team);
  if not saved @> '{"quantity":1,"observed_quantity":2}' or saved->>'operation_id' = state->>'operation_id'
    or not public.billing_due() ? team::text then raise exception 'Downgrade missing %', saved; end if;
  if not public.billing_apply(team,attempt,(saved->>'revision')::int,session_key,customer,sub,'active',1) then
    raise exception 'Downgrade not acknowledged'; end if;
  if public.billing_due() ? team::text then raise exception 'Settled downgrade still due'; end if;
  state := public.billing_read(team);
  if state->>'operation_id' = saved->>'operation_id' then raise exception 'Reused settled adjustment key'; end if;

  -- After two paid members drop to one, no paid units remain. Rejoining
  -- needs a fresh approval even when the old membership was paid for.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  perform public.leave_org(team);
  set local role service_role;
  state := public.billing_read(team);
  if not state @> '{"seats":1,"quantity":0,"observed_quantity":1}' or not public.billing_due() ? team::text then
    raise exception 'Solo subscription not queued for zero units'; end if;
  if not public.billing_apply(team,attempt,(state->>'revision')::int,session_key,customer,sub,'active',0) then
    raise exception 'Solo quantity not settled'; end if;
  set local role authenticated;
  if exists (select from public.accept_invite(invitation)) then raise exception 'Second seat added without approval'; end if;
  set local role service_role;
  state := public.billing_request(team,payer,peer,1,true);
  if not state @> '{"seats":1,"quantity":1,"observed_quantity":0}'
    or not public.billing_apply(team,attempt,(state->>'revision')::int,session_key,customer,sub,'active',1) then
    raise exception 'Second member did not bill one unit'; end if;
  state := public.billing_read(team);
  if not state @> '{"seats":2,"quantity":1,"observed_quantity":1,"pending_member":null}' then
    raise exception 'Second member not admitted'; end if;
  if not public.billing_apply(team,attempt,(state->>'revision')::int,session_key,customer,sub,'attention',1) then
    raise exception 'Failed to record payment lapse'; end if;
  if exists (select from public.team_subscriptions where org_id = team) then
    raise exception 'Non-paying team retained grant'; end if;
  set local role authenticated;
  perform public.accept_invite(invitation);
  set local role service_role;
  state := public.billing_read(team);
  if not public.billing_apply(team,attempt,(state->>'revision')::int,session_key,customer,sub,'ended',0) then
    raise exception 'Failed to cancel'; end if;
  if public.billing_read(team) is not null then raise exception 'Cancellation failed'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',guest::text,true);
  perform public.accept_invite(invitation);
  set local role service_role;
  state := public.billing_checkout(team,payer);
  if not state @> '{"seats":3,"quantity":2,"checkout_quantity":2}' then
    raise exception 'Three members should pay for two seats'; end if;
  if state->>'attempt_id' = attempt::text
    or public.billing_apply(team,attempt,0,session_key,customer,sub,'active',1) then
    raise exception 'Old checkout resurrected'; end if;
  reset role;
  update void_plan_private.team_billing set next_check_at = now() - interval '1 minute' where org_id = team;
  set local role service_role;
  if not public.billing_due() ? team::text
    or not public.billing_apply(team,(state->>'attempt_id')::uuid,0,null,null,null,'ended',0) then
    raise exception 'Abandoned checkout not reconciled'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',payer::text,true);
  perform public.delete_org(team);
end;
$$;
select 'Team billing passed' as result;
rollback;
