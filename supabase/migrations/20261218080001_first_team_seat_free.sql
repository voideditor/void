-- The first member of each team is free. The checkout snapshot stays
-- immutable for Stripe retries. A live subscription can shrink to zero units.
set local lock_timeout = '5s';

alter table void_plan_private.team_billing
  drop constraint team_billing_checkout_quantity_check,
  add constraint team_billing_checkout_quantity_check check (checkout_quantity > 0);

create or replace function void_plan_private.billing_units(seats integer) returns integer
language sql immutable strict set search_path = '' as $$
  select greatest(seats - 1, 0);
$$;

create or replace function public.billing_checkout(p_org uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform void_plan_private.lock_billing(p_org);
  if p_user is null or not exists (select from public.org_members where org_id = p_org and user_id = p_user and role = 'owner') then
    raise insufficient_privilege using message = 'Only a team owner can start checkout.';
  end if;
  if exists (select from public.team_subscriptions where org_id = p_org)
    or exists (select from void_plan_private.team_billing where org_id = p_org and status <> 'checkout') then
    raise sqlstate 'PT409' using message = 'This team already has a subscription.';
  end if;
  if not exists (select from public.org_members where org_id = p_org and user_id <> p_user) then
    raise sqlstate 'PT409' using message = 'Your first seat is free. Invite a teammate before upgrading.';
  end if;
  insert into void_plan_private.team_billing (org_id, payer_id, checkout_quantity)
    select p_org, p_user, void_plan_private.billing_units(count(*)::integer)
      from public.org_members where org_id = p_org
    on conflict (org_id) do nothing;
  return public.billing_read(p_org, p_user);
end;
$$;

-- Every new member of a subscribed team increases its bill, including
-- a second person rejoining a team that has dropped back to one member.
create or replace function void_plan_private.guard_billed_team() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  team uuid;
  bill void_plan_private.team_billing;
  seats integer;
begin
  if tg_table_name = 'orgs' then
    if exists (select from void_plan_private.team_billing where org_id = old.id) then
      raise sqlstate 'PT409' using message = 'Wait for checkout or the subscription to end before deleting this team.';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and (old.org_id,old.user_id) is distinct from (new.org_id,new.user_id)
    and exists (select from void_plan_private.team_billing where org_id in (old.org_id,new.org_id)) then
    raise sqlstate 'PT409' using message = 'Remove the old membership before changing teams.';
  end if;
  team := case when tg_op = 'DELETE' then old.org_id else new.org_id end;
  perform void_plan_private.lock_billing(team);
  select * into bill from void_plan_private.team_billing where org_id = team;
  if not found then return null; end if;
  if tg_op <> 'INSERT' and old.user_id = bill.payer_id and (tg_op = 'DELETE' or new.role <> 'owner') then
    raise sqlstate 'PT409' using message = 'The paying owner must stay until checkout or the subscription ends.';
  end if;
  if tg_op = 'UPDATE' then return null; end if;
  select count(*) into seats from public.org_members where org_id = team;
  if tg_op = 'INSERT' then
    if new.user_id is distinct from bill.pending_member or bill.status <> 'active'
        or bill.observed_quantity <> void_plan_private.billing_units(seats) then
      raise sqlstate 'PT409' using message = 'The paying owner must approve this seat first.';
    end if;
  end if;
  update void_plan_private.team_billing set
    revision = revision + 1, operation_id = gen_random_uuid(),
    pending_member = case when tg_op = 'INSERT' then null else pending_member end,
    next_check_at = case when tg_op = 'DELETE' then now() else next_check_at end
    where org_id = team;
  if tg_op = 'INSERT' then
    delete from void_plan_private.team_requests where org_id = team and user_id = new.user_id;
  end if;
  return null;
end;
$$;

create or replace function void_access.accept_invite(token text) returns table (org_id uuid, org_name text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  joining uuid;
  me uuid := auth.uid();
  state void_plan_private.billing_state;
begin
  if me is null then raise insufficient_privilege using message = 'Sign in to join a team.'; end if;
  if octet_length(token) <= 128 then
    select i.org_id into joining from public.org_invites i where i.token = lower(btrim(accept_invite.token));
  end if;
  if joining is null then raise exception 'That invite link is invalid or has been reset. Ask for a new one.'; end if;
  perform void_plan_private.lock_billing(joining);
  perform 1 from public.org_invites i where i.org_id = joining and i.token = lower(btrim(accept_invite.token)) for update;
  if not found then raise exception 'That invite link is invalid or has been reset. Ask for a new one.'; end if;

  if not exists (select from public.org_members m where m.org_id = joining and m.user_id = me) then
    select * into state from void_plan_private.billing_state b where b.org_id = joining;
    if found then
      if state.status = 'checkout' then
        raise sqlstate 'PT409' using message = 'The team is checking out. Try this link again after checkout.';
      end if;
      insert into void_plan_private.team_requests (org_id, user_id) values (joining, me) on conflict do nothing;
      -- The eventual membership insert runs under the service role, without
      -- the user's JWT. Account for it now, once per distinct request.
      if found then perform void_access.charge(me,'daily org_members creation','day',1,0,50,0); end if;
      return;
    end if;
    insert into public.org_members (org_id,user_id,role) values (joining,me,'member') on conflict do nothing;
  end if;
  return query select o.id, o.name from public.orgs o where o.id = joining;
end;
$$;

create or replace function void_plan_private.remaining_sends(org uuid) returns integer
language plpgsql volatile set search_path = '' as $$
declare
  trial void_plan_private.team_trials;
  first_sender uuid;
begin
  if exists (select from public.team_subscriptions where org_id = org) then return null; end if;
  select * into trial from void_plan_private.team_trials where org_id = org;
  -- Going back to one person costs nothing. Keep the original trial and
  -- send history so inviting someone back cannot reset the allowance.
  if not exists (select from public.org_members where org_id = org and user_id <> auth.uid()) then return null; end if;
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
    and exists (select from public.org_members peer where peer.org_id = o.id and peer.user_id <> p_user)
  where owner.user_id = p_user and owner.role = 'owner';
$$;

-- Invalidate observations and Stripe adjustment keys from the previous
-- price schedule. Keep the observed quantity and pending member intact.
-- The worker expires outdated open checkouts and prorates paid decreases.
update void_plan_private.team_billing b
set revision = b.revision + 1, operation_id = gen_random_uuid(), next_check_at = now()
from void_plan_private.billing_state s
where s.org_id = b.org_id
  and (s.pending_member is not null
    or (case when s.status = 'checkout' then s.checkout_quantity else s.observed_quantity end)
        <> void_plan_private.billing_units(s.seats));

notify pgrst, 'reload schema';
