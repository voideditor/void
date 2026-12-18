-- One free trial per team. Record only its two possible notices, never the
-- recipient, message content, billing details or an access token.
set local lock_timeout = '2s';
-- Take the locks in send order before creating the trial foreign key. A
-- concurrent tenth send must either commit before seeding, or see the trigger.
lock table void_plan_private.team_sends in share row exclusive mode;
create table void_plan_private.team_emails (
  event_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references void_plan_private.team_trials (org_id) on delete cascade,
  kind text not null check (kind in ('trial_ending','sync_paused')),
  due_at timestamptz not null,
  attempts integer not null default 0,
  lease_id uuid,
  retry_at timestamptz,
  payload_digest bytea,
  sent_at timestamptz,
  unique (org_id, kind)
);
create index team_emails_due on void_plan_private.team_emails (due_at, event_id) where sent_at is null;
alter table void_plan_private.team_emails enable row level security;
revoke all on void_plan_private.team_emails from public, anon, authenticated, service_role;

-- start_team_trial runs first on the same insert. Both the direct publish
-- path and reservations already hold the team lock. Once scheduled, even
-- a very large batch requires just one lookup per affected team.
create function void_plan_private.schedule_team_emails(team uuid, reached_at timestamptz) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  ends_at timestamptz;
begin
  if exists (select from void_plan_private.team_emails where org_id = team) then return; end if;
  select started_at + interval '168 hours' into ends_at
    from void_plan_private.team_trials where org_id = team and not upgraded;
  if ends_at is null or void_plan_private.free_sends_left(team) <> 0 then return; end if;

  -- A team using its tenth send after expiry only needs the pause notice.
  -- During installation NULL means the ledger predates the worker. Suppress
  -- historical pauses, even if an old team subsequently goes solo and sends.
  insert into void_plan_private.team_emails (org_id, kind, due_at)
    values (team, 'sync_paused', case
      when reached_at is null and ends_at <= statement_timestamp() then '-infinity'::timestamptz
      else greatest(ends_at, reached_at) end);
  if ends_at > coalesce(reached_at, statement_timestamp()) then
    insert into void_plan_private.team_emails (org_id, kind, due_at)
      values (team, 'trial_ending', ends_at - interval '24 hours');
  end if;
end;
$$;
create function void_plan_private.team_email_threshold() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform void_plan_private.schedule_team_emails(added.org_id, clock_timestamp())
    from (select distinct org_id from added_sends) added;
  return null;
end;
$$;
revoke all on function void_plan_private.schedule_team_emails(uuid,timestamptz),
  void_plan_private.team_email_threshold() from public, anon, authenticated, service_role;

create trigger team_email_threshold after insert on void_plan_private.team_sends
  referencing new table as added_sends for each statement execute function void_plan_private.team_email_threshold();
do $$
begin
  perform void_plan_private.schedule_team_emails(org_id, null)
    from void_plan_private.team_trials where not upgraded;
end;
$$;

-- The server claims one event immediately before sending. Recheck access,
-- billing and delivery details on every attempt. An open checkout can finish
-- at any moment. Stripe handles existing subscriptions, including arrears.
-- The 23-hour window leaves an hour between warning and pause, and keeps
-- even lost acknowledgements within Resend's 24-hour idempotency window.
create function void_access.claim_team_email()
returns table(event_id uuid, lease_id uuid, kind text, email text, team_id uuid, team_name text, trial_ends_at timestamptz)
language sql security definer set search_path = '' as $$
  with candidate as (
    select q.event_id, u.email, o.name, t.started_at + interval '168 hours' as ends_at, d.digest
    from void_plan_private.team_emails q
    join void_plan_private.team_trials t on t.org_id = q.org_id
    join public.orgs o on o.id = q.org_id
    join public.org_members m on m.org_id = q.org_id and m.role = 'owner'
    join auth.users u on u.id = m.user_id
    cross join lateral (
      select sha256(convert_to(jsonb_build_array(q.event_id, u.id, u.email, o.name,
        extract(epoch from t.started_at))::text, 'UTF8')) as digest
    ) d
    where q.sent_at is null and q.attempts < 6
      and q.due_at <= statement_timestamp() and q.due_at > statement_timestamp() - interval '23 hours'
      and (q.retry_at is null or q.retry_at <= statement_timestamp())
      and not t.upgraded and t.started_at is not null
      and (q.kind = 'trial_ending') = (t.started_at + interval '168 hours' > statement_timestamp())
      and not exists (select from public.team_subscriptions where org_id = q.org_id)
      and not exists (select from void_plan_private.team_billing where org_id = q.org_id)
      and void_plan_private.free_sends_left(q.org_id) = 0
      and exists (
        select from public.org_members member
        where member.org_id = q.org_id and exists (
          select from void_plan_private.team_sends s where s.org_id = member.org_id and s.sender_id = member.user_id
        ) offset 1
      )
      and u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= statement_timestamp())
      and (q.payload_digest is null or q.payload_digest = d.digest)
    order by q.due_at, q.event_id, m.joined_at, m.user_id
    limit 1 for update of q skip locked for no key update of o skip locked
  )
  update void_plan_private.team_emails q
    set lease_id = gen_random_uuid(), attempts = q.attempts + 1, payload_digest = c.digest,
      retry_at = statement_timestamp() + interval '5 minutes'
  from candidate c where q.event_id = c.event_id
  returning q.event_id, q.lease_id, q.kind, c.email::text, q.org_id, c.name::text, c.ends_at;
$$;

-- A timed-out worker cannot acknowledge a later worker's lease. Only an
-- accepted send is final. Back off explicit failures by 15, 30, 60, ... min.
create function void_access.finish_team_email(p_event_id uuid, p_lease_id uuid, p_sent boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update void_plan_private.team_emails
    set lease_id = null,
      sent_at = case when p_sent then statement_timestamp() end,
      retry_at = case when not p_sent then statement_timestamp() + interval '15 minutes' * (1 << (attempts - 1)) end
    where event_id = p_event_id and lease_id = p_lease_id and p_sent is not null and sent_at is null;
  return found;
end;
$$;

create function public.claim_team_email()
returns table(event_id uuid, lease_id uuid, kind text, email text, team_id uuid, team_name text, trial_ends_at timestamptz)
language sql security invoker set search_path = '' as $$
  select * from void_access.claim_team_email();
$$;
create function public.finish_team_email(p_event_id uuid, p_lease_id uuid, p_sent boolean) returns boolean
language sql security invoker set search_path = '' as $$
  select void_access.finish_team_email(p_event_id, p_lease_id, p_sent);
$$;

revoke all on function public.claim_team_email(), void_access.claim_team_email(),
  public.finish_team_email(uuid,uuid,boolean), void_access.finish_team_email(uuid,uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.claim_team_email(), void_access.claim_team_email(),
  public.finish_team_email(uuid,uuid,boolean), void_access.finish_team_email(uuid,uuid,boolean)
  to service_role;
notify pgrst, 'reload schema';
