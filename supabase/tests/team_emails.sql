-- Synthetic users only. Change the fixture clocks rather than sleeping.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  reader uuid := gen_random_uuid();
  team uuid;
  project uuid;
  chat uuid := gen_random_uuid();
  late uuid;
  trial_end timestamptz := statement_timestamp() + interval '24 hours';
  first_claim record;
  retry record;
  paused record;
  caller text;
  sent record;
begin
  foreach caller in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(caller,'void_plan_private.team_emails','select,insert,update,delete,trigger')
      or has_function_privilege(caller,'void_plan_private.schedule_team_emails(uuid,timestamptz)','execute')
      or has_function_privilege(caller,'void_plan_private.team_email_threshold()','execute')
      or exists (select from unnest(array['public.claim_team_email()', 'void_access.claim_team_email()',
          'public.finish_team_email(uuid,uuid,boolean)', 'void_access.finish_team_email(uuid,uuid,boolean)']) rpc
        where has_function_privilege(caller,rpc,'execute') <> (caller = 'service_role'))
    then raise exception 'Unexpected email grants for %', caller; end if;
  end loop;
  if not (select relrowsecurity from pg_class where oid = 'void_plan_private.team_emails'::regclass)
    then raise exception 'Queue RLS disabled'; end if;

  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id,'owner@example.test',now()),(peer,'peer@example.test',now()),(reader,'reader@example.test',now());
  select id into strict team from public.orgs where created_by = owner_id;
  select id into strict late from public.orgs where created_by = peer;
  update public.orgs set sharing = true where id in (team, late);
  update public.orgs set name = 'First team' where id = team;
  insert into public.org_members(org_id, user_id) values (team,peer),(team,reader),(late,owner_id);

  -- Nine solo sends, then the second person's first message. This tests the
  -- ordering of both statement triggers in the same authenticated request.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.reserve_team_messages(team,array(select i::text from generate_series(1,9) i));
  reset role;
  if exists (select from void_plan_private.team_emails) then raise exception 'Solo mail scheduled'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  begin
    perform public.reserve_team_message(team,'rollback');
    raise sqlstate 'T0001';
  exception when sqlstate 'T0001' then null; end;
  reset role;
  if exists (select from void_plan_private.team_emails) then raise exception 'Rolled back send scheduled mail'; end if;
  set local role authenticated;
  -- An older desktop may publish directly and reserve that same ID later.
  insert into public.projects(org_id,repo,name) values(team,'github.com/test/mail','Test') returning id into project;
  insert into public.tasks(id,project_id,org_id,status) values(chat,project,team,'working');
  insert into public.task_chats(id,task_id,kind) values(chat,chat,'manager');
  insert into public.messages(id,chat_id,seq,role,parts) values('first',chat,0,'user','[{"type":"text","text":"Hi"}]');
  perform public.reserve_team_message(team,'first');
  reset role;
  if (select count(*) from void_plan_private.team_emails where org_id = team) <> 2 or exists (
    select from void_plan_private.team_emails q join void_plan_private.team_trials t using(org_id)
      where q.org_id = team and q.due_at <> t.started_at +
        case q.kind when 'trial_ending' then interval '144 hours' else interval '168 hours' end
  ) or exists (select from public.claim_team_email()) then raise exception 'Early, duplicate or missing schedule'; end if;

  update void_plan_private.team_trials set started_at = trial_end - interval '168 hours' where org_id = team;
  update void_plan_private.team_emails set due_at = case kind when 'trial_ending' then statement_timestamp()
    else trial_end end where org_id = team;
  delete from public.org_members where org_id = team and user_id = peer;
  if exists (select from public.claim_team_email()) then raise exception 'Former sender qualified'; end if;
  insert into public.org_members(org_id,user_id) values (team,peer);
  update auth.users set email_confirmed_at = null where id = owner_id;
  if exists (select from public.claim_team_email()) then raise exception 'Unverified owner qualified'; end if;
  update auth.users set email_confirmed_at = now(), banned_until = now() + interval '1 day' where id = owner_id;
  if exists (select from public.claim_team_email()) then raise exception 'Suspended owner qualified'; end if;
  update auth.users set banned_until = null, deleted_at = now() where id = owner_id;
  if exists (select from public.claim_team_email()) then raise exception 'Deleted owner qualified'; end if;
  update auth.users set deleted_at = null where id = owner_id;
  insert into void_plan_private.team_billing(org_id,payer_id,checkout_quantity) values(team,owner_id,2);
  if exists (select from public.claim_team_email()) then raise exception 'Checkout in progress'; end if;
  update void_plan_private.team_billing set status = 'attention' where org_id = team;
  if exists (select from public.claim_team_email()) then raise exception 'Duplicate billing notice'; end if;
  delete from void_plan_private.team_billing where org_id = team;

  set local role service_role;
  select * into strict first_claim from public.claim_team_email();
  if first_claim.kind <> 'trial_ending' or first_claim.team_id <> team or first_claim.team_name <> 'First team'
    or first_claim.email <> 'owner@example.test' or first_claim.trial_ends_at <> trial_end
    or exists (select from public.claim_team_email())
    or public.finish_team_email(first_claim.event_id,gen_random_uuid(),true)
    or public.finish_team_email(first_claim.event_id,first_claim.lease_id,null)
  then raise exception 'Wrong recipient, duplicate lease or invalid ack'; end if;
  if not public.finish_team_email(first_claim.event_id,first_claim.lease_id,false)
    or exists (select from public.claim_team_email()) then raise exception 'Failure not delayed'; end if;
  reset role;
  update void_plan_private.team_emails set retry_at = statement_timestamp() where event_id = first_claim.event_id
    and retry_at = statement_timestamp() + interval '15 minutes';
  if not found then raise exception 'Retry delay incorrect'; end if;
  update auth.users set email = 'changed@example.test' where id = owner_id;
  if exists (select from public.claim_team_email()) then raise exception 'Changed address on retry'; end if;
  update auth.users set email = 'owner@example.test' where id = owner_id;
  update public.orgs set name = 'Renamed team' where id = team;
  if exists (select from public.claim_team_email()) then raise exception 'Changed payload on retry'; end if;
  update public.orgs set name = 'First team' where id = team;

  select * into strict retry from public.claim_team_email();
  if retry.event_id <> first_claim.event_id or retry.lease_id = first_claim.lease_id
    then raise exception 'Retry identity error'; end if;
  -- Simulate a crash after Resend accepts a message but before acknowledgement.
  update void_plan_private.team_emails set retry_at = statement_timestamp() where event_id = retry.event_id
    and retry_at = statement_timestamp() + interval '5 minutes';
  select * into strict sent from public.claim_team_email();
  if sent.event_id <> retry.event_id or sent.lease_id = retry.lease_id
    or public.finish_team_email(retry.event_id,retry.lease_id,true)
    or not public.finish_team_email(sent.event_id,sent.lease_id,true)
    or public.finish_team_email(sent.event_id,sent.lease_id,false)
    or exists (select from public.claim_team_email())
  then raise exception 'Stale lease or repeated delivery'; end if;

  -- A missed reminder cannot become a second notice close to expiry.
  update void_plan_private.team_emails set sent_at = null, due_at = statement_timestamp() - interval '23 hours'
    where event_id = sent.event_id;
  update void_plan_private.team_trials set started_at = statement_timestamp() - interval '167 hours' where org_id = team;
  if exists (select from public.claim_team_email()) then raise exception 'Stale warning'; end if;

  -- At 168 hours the last free message has already been consumed.
  update void_plan_private.team_trials set started_at = statement_timestamp() - interval '168 hours' where org_id = team;
  update void_plan_private.team_emails set due_at = statement_timestamp() where org_id = team and kind = 'sync_paused';
  select * into strict paused from public.claim_team_email();
  if paused.kind <> 'sync_paused' or paused.event_id = sent.event_id or paused.team_id <> team
    then raise exception 'Missing distinct pause event'; end if;
  update void_plan_private.team_emails set retry_at = statement_timestamp() where event_id = paused.event_id;
  insert into public.team_subscriptions(org_id,payer_id) values(team,owner_id);
  if exists (select from public.claim_team_email()) then raise exception 'Upgraded during retry'; end if;
  delete from public.team_subscriptions where org_id = team;
  if exists (select from public.claim_team_email()) then raise exception 'Consumed trial reactivated'; end if;

  -- Expired but under ten. Only the later tenth send triggers a pause email.
  insert into void_plan_private.team_sends(org_id,sender_id,message_id)
    select late,case when n = 1 then peer else owner_id end,n::text from generate_series(1,9)n;
  update void_plan_private.team_trials set started_at = now() - interval '30 days' where org_id = late;
  perform void_plan_private.schedule_team_emails(late,null);
  if exists (select from void_plan_private.team_emails where org_id = late)
    then raise exception 'Nine sends qualified'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  select * into strict sent from public.reserve_team_messages(late,array['tenth','blocked']);
  if sent.accepted <> 1 or sent.seats <> 2 then raise exception 'Sending limit changed'; end if;
  reset role;
  if (select count(*) from void_plan_private.team_emails where org_id = late) <> 1
    or not exists (select from void_plan_private.team_emails where org_id = late and kind = 'sync_paused'
      and due_at between statement_timestamp() and clock_timestamp()) then raise exception 'Late pause missed'; end if;
  update void_plan_private.team_emails set due_at = statement_timestamp() where org_id = late;
  select * into strict paused from public.claim_team_email();
  if paused.email <> 'peer@example.test' or paused.team_id <> late then raise exception 'Wrong team owner'; end if;
  update void_plan_private.team_emails set retry_at = null, attempts = 6 where org_id = late;
  if exists (select from public.claim_team_email()) then raise exception 'Retry budget exceeded'; end if;
  update void_plan_private.team_emails set attempts = 1, due_at = now() - interval '23 hours' where org_id = late;
  if exists (select from public.claim_team_email()) then raise exception 'Stale retry claimed'; end if;

  -- On migration, even recently expired teams should get no backlog.
  delete from void_plan_private.team_emails where org_id = late;
  update void_plan_private.team_trials set started_at = statement_timestamp() - interval '169 hours' where org_id = late;
  perform void_plan_private.schedule_team_emails(late,null);
  if exists (select from public.claim_team_email()) then raise exception 'Historical pause sent'; end if;
  delete from public.orgs where id = late;
  if exists (select from void_plan_private.team_emails where org_id = late)
    then raise exception 'Deleted team retained email schedule'; end if;
end;
$$;
rollback;
select 'Team email checks passed' as result;
