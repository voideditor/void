-- One email to each new account, from Andrew: where they found Void, and what they hoped to get out of it. Keeps who is due
-- one and whether it went, never an address or a name. Accounts from before this get none. The two functions the site calls
-- are in public, as the Data API serves nothing else of ours, for its service role alone.
set local lock_timeout = '2s';
create table void_private.welcome_emails (
  event_id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  due_at timestamptz not null,
  attempts integer not null default 0,
  lease_id uuid,
  retry_at timestamptz,
  sent_at timestamptz
);
create index welcome_emails_due on void_private.welcome_emails (due_at, event_id) where sent_at is null;
alter table void_private.welcome_emails enable row level security;
revoke all on void_private.welcome_emails from public, anon, authenticated, service_role;

-- Due 20 minutes after the account's email is confirmed: at once with Google, by its code otherwise. An address nobody
-- confirmed gets none, so signing up with a stranger's never writes to them.
create function void_private.welcome_account() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into void_private.welcome_emails (user_id, due_at)
    values (new.id, statement_timestamp() + interval '20 minutes') on conflict (user_id) do nothing;
  return null;
exception when others then
  -- An email is never worth failing a sign-up for.
  raise warning 'No welcome email for this account: %', sqlerrm;
  return null;
end;
$$;

create trigger welcome_new_user after insert on auth.users for each row
  when (new.email_confirmed_at is not null) execute function void_private.welcome_account();
create trigger welcome_confirmed_user after update of email_confirmed_at on auth.users for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null) execute function void_private.welcome_account();

-- The site claims one at a time, right before sending it, as it does team emails (20261218193014_team_emails.sql): the same
-- leases, retries and 23 hours, within the 24 that Resend knows a repeat for. The name is Google's, null without one.
create function public.claim_welcome_email()
returns table(event_id uuid, lease_id uuid, email text, name text)
language sql security definer set search_path = '' as $$
  with candidate as (
    select q.event_id, u.email,
      coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(u.raw_user_meta_data ->> 'name'), '')) as name
    from void_private.welcome_emails q
    join auth.users u on u.id = q.user_id
    where q.sent_at is null and q.attempts < 6
      and q.due_at <= statement_timestamp() and q.due_at > statement_timestamp() - interval '23 hours'
      and (q.retry_at is null or q.retry_at <= statement_timestamp())
      and u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= statement_timestamp())
    order by q.due_at, q.event_id
    limit 1 for update of q skip locked
  )
  update void_private.welcome_emails q
    set lease_id = gen_random_uuid(), attempts = q.attempts + 1, retry_at = statement_timestamp() + interval '5 minutes'
  from candidate c where q.event_id = c.event_id
  returning q.event_id, q.lease_id, c.email::text, left(c.name, 200);
$$;

create function public.finish_welcome_email(p_event_id uuid, p_lease_id uuid, p_sent boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update void_private.welcome_emails
    set lease_id = null,
      sent_at = case when p_sent then statement_timestamp() end,
      retry_at = case when not p_sent then statement_timestamp() + interval '15 minutes' * (1 << (attempts - 1)) end
    where event_id = p_event_id and lease_id = p_lease_id and p_sent is not null and sent_at is null;
  return found;
end;
$$;

revoke all on function void_private.welcome_account(), public.claim_welcome_email(), public.finish_welcome_email(uuid,uuid,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_welcome_email(), public.finish_welcome_email(uuid,uuid,boolean) to service_role;
notify pgrst, 'reload schema';
