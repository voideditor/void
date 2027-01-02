-- Synthetic accounts only, all rolled back. Changes the clocks in the queue rather than sleeping.
begin;
do $$
declare
  google uuid := gen_random_uuid();
  typed uuid := gen_random_uuid();
  gone uuid := gen_random_uuid();
  caller text;
  first_claim record;
  retry record;
  sent record;
begin
  foreach caller in array array['anon','authenticated','service_role'] loop
    if has_table_privilege(caller,'void_private.welcome_emails','select,insert,update,delete,trigger')
      or has_function_privilege(caller,'void_private.welcome_account()','execute')
      or exists (select from unnest(array['public.claim_welcome_email()', 'public.finish_welcome_email(uuid,uuid,boolean)']) rpc
        where has_function_privilege(caller,rpc,'execute') <> (caller = 'service_role'))
    then raise exception 'Unexpected welcome email grants for %', caller; end if;
  end loop;
  if not (select relrowsecurity from pg_class where oid = 'void_private.welcome_emails'::regclass)
    then raise exception 'Queue RLS disabled'; end if;
  delete from void_private.welcome_emails;

  -- Supabase Auth makes the account, then confirms it. Until its email is confirmed there's nothing to send.
  insert into auth.users(id,email,raw_user_meta_data) values
    (google,'google@example.test','{"full_name":" Ada Lovelace ","name":"Other"}'),(typed,'typed@example.test','{"full_name":" "}');
  if exists (select from void_private.welcome_emails) then raise exception 'Unconfirmed account queued'; end if;
  update auth.users set email_confirmed_at = now() where id = google;
  if (select count(*) from void_private.welcome_emails where user_id = google
      and due_at = statement_timestamp() + interval '20 minutes') <> 1 then raise exception 'Not due in 20 minutes'; end if;
  if exists (select from public.claim_welcome_email()) then raise exception 'Sent early'; end if;

  -- An account from before the queue, whatever Auth writes to it later.
  insert into auth.users(id,email,email_confirmed_at) values (gone,'gone@example.test',now() - interval '1 year');
  delete from void_private.welcome_emails where user_id = gone;
  update auth.users set email_confirmed_at = now(), email = 'old@example.test' where id = gone;
  if exists (select from void_private.welcome_emails where user_id = gone) then raise exception 'Old account queued'; end if;

  -- Due, and still someone to write to.
  update void_private.welcome_emails set due_at = statement_timestamp() where user_id = google;
  update auth.users set email_confirmed_at = null where id = google;
  if exists (select from public.claim_welcome_email()) then raise exception 'Unconfirmed address claimed'; end if;
  update auth.users set email_confirmed_at = now(), banned_until = now() + interval '1 day' where id = google;
  if exists (select from public.claim_welcome_email()) then raise exception 'Suspended account claimed'; end if;
  update auth.users set banned_until = null, deleted_at = now() where id = google;
  if exists (select from public.claim_welcome_email()) then raise exception 'Deleted account claimed'; end if;
  update auth.users set deleted_at = null where id = google;
  if (select count(*) from void_private.welcome_emails where user_id = google and due_at = statement_timestamp()) <> 1
    then raise exception 'Confirming again changed when it is due'; end if;

  set local role service_role;
  select * into strict first_claim from public.claim_welcome_email();
  if first_claim.email <> 'google@example.test' or first_claim.name <> 'Ada Lovelace'
    or exists (select from public.claim_welcome_email())
    or public.finish_welcome_email(first_claim.event_id,gen_random_uuid(),true)
    or public.finish_welcome_email(first_claim.event_id,first_claim.lease_id,null)
  then raise exception 'Wrong recipient, duplicate lease or invalid ack'; end if;
  if not public.finish_welcome_email(first_claim.event_id,first_claim.lease_id,false)
    or exists (select from public.claim_welcome_email()) then raise exception 'Failure not delayed'; end if;
  reset role;
  update void_private.welcome_emails set retry_at = statement_timestamp() where event_id = first_claim.event_id
    and retry_at = statement_timestamp() + interval '15 minutes';
  if not found then raise exception 'Retry delay incorrect'; end if;
  select * into strict retry from public.claim_welcome_email();
  if retry.event_id <> first_claim.event_id or retry.lease_id = first_claim.lease_id
    then raise exception 'Retry identity error'; end if;

  -- A run that died after Resend took the email: the next one asks with the same event, and only it can finish.
  update void_private.welcome_emails set retry_at = statement_timestamp() where event_id = retry.event_id
    and retry_at = statement_timestamp() + interval '5 minutes';
  select * into strict sent from public.claim_welcome_email();
  if sent.event_id <> retry.event_id or public.finish_welcome_email(retry.event_id,retry.lease_id,true)
    or not public.finish_welcome_email(sent.event_id,sent.lease_id,true)
    or public.finish_welcome_email(sent.event_id,sent.lease_id,false)
  then raise exception 'Stale lease or repeated delivery'; end if;

  -- Once each, for good: confirming again starts nothing over.
  update void_private.welcome_emails set retry_at = null;
  update auth.users set email_confirmed_at = null where id = google;
  update auth.users set email_confirmed_at = now() where id = google;
  if exists (select from public.claim_welcome_email()) then raise exception 'Sent twice'; end if;

  -- No name to greet with. Six tries and 23 hours at most.
  update auth.users set email_confirmed_at = now() where id = typed;
  update void_private.welcome_emails set due_at = statement_timestamp(), attempts = 6 where user_id = typed;
  if exists (select from public.claim_welcome_email()) then raise exception 'Retry budget exceeded'; end if;
  update void_private.welcome_emails set attempts = 0, due_at = statement_timestamp() - interval '23 hours' where user_id = typed;
  if exists (select from public.claim_welcome_email()) then raise exception 'Stale email claimed'; end if;
  update void_private.welcome_emails set due_at = statement_timestamp() where user_id = typed;
  select * into strict sent from public.claim_welcome_email();
  if sent.email <> 'typed@example.test' or sent.name is not null then raise exception 'Blank name kept'; end if;
  delete from auth.users where id = typed;
  if exists (select from void_private.welcome_emails where user_id = typed)
    then raise exception 'Deleted account kept its email'; end if;

  -- Whatever's wrong with the queue, people can still sign up. Warns once here.
  alter table void_private.welcome_emails rename to welcome_emails_gone;
  insert into auth.users(email,email_confirmed_at) values ('unlucky@example.test',now());
  if not exists (select from auth.users where email = 'unlucky@example.test') then raise exception 'Sign-up failed'; end if;
end;
$$;
rollback;
select 'Welcome email checks passed' as result;
