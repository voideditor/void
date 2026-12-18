-- The send ledger has no timestamps. Existing collaborating teams receive the
-- full week at rollout. Teams with a subscription have already used the offer.
set local lock_timeout = '5s';
lock table void_plan_private.team_sends, public.team_subscriptions in share row exclusive mode;

create table void_plan_private.team_trials (
  org_id uuid primary key references public.orgs(id) on delete cascade,
  started_at timestamptz,
  upgraded boolean not null default false,
  check (started_at is not null or upgraded)
);
alter table void_plan_private.team_trials enable row level security;
revoke all on void_plan_private.team_trials from public, anon, authenticated, service_role;

-- Two probes of the ledger's primary key avoid scanning a long solo history.
create function void_plan_private.has_two_senders(team uuid) returns boolean
language sql stable set search_path = '' as $$
  select (select sender_id from void_plan_private.team_sends where org_id = team order by sender_id limit 1)
      <> (select sender_id from void_plan_private.team_sends where org_id = team order by sender_id desc limit 1);
$$;
revoke all on function void_plan_private.has_two_senders(uuid) from public, anon, authenticated, service_role;

insert into void_plan_private.team_trials (org_id, started_at)
  select id, statement_timestamp() from public.orgs where void_plan_private.has_two_senders(id);

insert into void_plan_private.team_trials (org_id, upgraded)
  select org_id, true from public.team_subscriptions
  union select org_id, true from void_plan_private.team_billing where status in ('active','attention')
  on conflict (org_id) do update set upgraded = true;

-- Both reservation RPCs and the direct publication trigger already hold
-- lock_sends until commit. Start once, after actual inserts, never on a read,
-- invite, client timestamp, duplicate retry or rolled-back batch.
create function void_plan_private.start_team_trial() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into void_plan_private.team_trials as t (org_id, started_at)
    select added.org_id, clock_timestamp()
    from (select distinct org_id from new_sends) added
    where not exists (select from void_plan_private.team_trials r
      where r.org_id = added.org_id and r.started_at is not null)
      and void_plan_private.has_two_senders(added.org_id)
    on conflict (org_id) do update set started_at = excluded.started_at where t.started_at is null;
  return null;
end;
$$;
revoke all on function void_plan_private.start_team_trial() from public, anon, authenticated, service_role;
create trigger start_team_trial after insert on void_plan_private.team_sends
  referencing new table as new_sends for each statement execute function void_plan_private.start_team_trial();

-- Only a confirmed grant consumes the trial. Opening or canceling a hosted
-- checkout doesn't. This record survives a subsequent subscription deletion.
create function void_plan_private.consume_team_trial() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into void_plan_private.team_trials as t (org_id, upgraded) values (new.org_id, true)
    on conflict (org_id) do update set upgraded = true where not t.upgraded;
  return null;
end;
$$;
revoke all on function void_plan_private.consume_team_trial() from public, anon, authenticated, service_role;
create trigger consume_team_trial after insert on public.team_subscriptions
  for each row execute function void_plan_private.consume_team_trial();

-- NULL means unlimited. The free week lasts exactly 168 hours across DST.
-- A trial never clears the first ten sends. The count is bounded even if
-- thousands of messages were shared during the week.
create function void_plan_private.free_sends_left(team uuid) returns integer
language sql stable set search_path = '' as $$
  select 10 - count(*)::integer from
    (select from void_plan_private.team_sends where org_id = team limit 10) used;
$$;
revoke all on function void_plan_private.free_sends_left(uuid) from public, anon, authenticated, service_role;

create or replace function void_plan_private.remaining_sends(org uuid) returns integer
language plpgsql volatile set search_path = '' as $$
declare
  trial void_plan_private.team_trials;
  first_sender uuid;
begin
  if exists (select from public.team_subscriptions where org_id = org) then return null; end if;
  select * into trial from void_plan_private.team_trials where org_id = org;
  -- Before a second sender, even a large first batch from that person is
  -- admitted. Its insert starts the clock while still holding the team lock.
  if not found then return null; end if;
  if trial.started_at is null then
    -- Upgraded before anyone collaborated, then downgraded. Solo stays free.
    select sender_id into first_sender from void_plan_private.team_sends where org_id = org limit 1;
    if not found or first_sender = auth.uid() then return null; end if;
    return greatest(1, void_plan_private.free_sends_left(org));
  end if;
  if not trial.upgraded and clock_timestamp() < trial.started_at + interval '168 hours' then return null; end if;
  return void_plan_private.free_sends_left(org);
end;
$$;

-- Keep the original owner-only projection and privileges. Supply a date
-- while the free week is active and a count only when the ten-send rule
-- applies. No usage or sender identities leave the server for other teams.
create or replace function public.billing_teams(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'name', o.name,
    'seats', (select count(*) from public.org_members m where m.org_id = o.id),
    'status', case when b.payer_id = p_user then b.status
      when b.org_id is not null or s.org_id is not null then 'manual' else 'free' end,
    'trialEndsAt', case when not trial.upgraded and trial.started_at + interval '168 hours' > statement_timestamp()
      then trial.started_at + interval '168 hours' end,
    'freeMessagesLeft', case when trial.started_at is not null
      and (trial.upgraded or trial.started_at + interval '168 hours' <= statement_timestamp())
      then void_plan_private.free_sends_left(o.id) end,
    'requests', coalesce((select jsonb_agg(jsonb_build_object('userId', r.user_id, 'name', coalesce(p.display_name, 'Someone'))
        order by r.requested_at, r.user_id)
      from void_plan_private.team_requests r join public.profiles p on p.id = r.user_id
      where r.org_id = o.id and b.payer_id = p_user), '[]'::jsonb)
  ) order by o.created_at, o.id), '[]'::jsonb)
  from public.org_members owner join public.orgs o on o.id = owner.org_id
  left join void_plan_private.team_billing b on b.org_id = o.id
  left join public.team_subscriptions s on s.org_id = o.id
  left join void_plan_private.team_trials trial on trial.org_id = o.id and s.org_id is null
    and (b.org_id is null or (b.payer_id = p_user and b.status = 'checkout'))
  where owner.user_id = p_user and owner.role = 'owner';
$$;

notify pgrst, 'reload schema';
