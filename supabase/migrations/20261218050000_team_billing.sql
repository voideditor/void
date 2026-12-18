-- A team has at most one open Checkout or live Stripe subscription. Keep all
-- provider IDs out of the client API. team_subscriptions remains the active
-- entitlement, including any pre-existing grants managed outside Stripe.
set local lock_timeout = '5s';

create table void_plan_private.team_billing (
  org_id uuid primary key,
  payer_id uuid not null,
  foreign key (org_id, payer_id) references public.org_members (org_id, user_id) deferrable initially deferred,
  attempt_id uuid not null unique default gen_random_uuid(),
  started_at timestamptz not null default now(),
  checkout_quantity integer not null check (checkout_quantity = 1 or checkout_quantity >= 3),
  session_id text unique,
  customer_id text unique,
  subscription_id text unique,
  status text not null default 'checkout' check (status in ('checkout','active','attention')),
  observed_quantity integer not null default 0 check (observed_quantity >= 0),
  revision integer not null default 0,
  operation_id uuid not null default gen_random_uuid(),
  pending_member uuid,
  next_check_at timestamptz not null default now() + interval '1 hour'
);
create index team_billing_due on void_plan_private.team_billing (next_check_at);

-- A request gives no team access. Removing a member revokes the invite, and
-- invalidates requests made with that invite, including any in flight.
create table void_plan_private.team_requests (
  org_id uuid references void_plan_private.team_billing (org_id) on delete cascade,
  user_id uuid references auth.users (id) on delete cascade,
  requested_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index team_requests_user on void_plan_private.team_requests (user_id);
alter table void_plan_private.team_billing enable row level security;
alter table void_plan_private.team_requests enable row level security;
revoke all on void_plan_private.team_billing, void_plan_private.team_requests
  from public, anon, authenticated, service_role;
create trigger meter_inserts after insert on void_plan_private.team_requests
  referencing new table as changed_rows for each statement execute function void_access.meter_changes();

-- A single $20 unit covers one or two people. The third person changes the
-- total to three units. Count readers and the payer, plus one approved join.
create function void_plan_private.billing_units(seats integer) returns integer
language sql immutable strict set search_path = '' as $$
  select case when seats <= 2 then 1 else seats end;
$$;
revoke all on function void_plan_private.billing_units(integer) from public, anon, authenticated, service_role;

-- Freeze the Checkout payload for retries. Once Stripe has a subscription,
-- use current membership so a departure during Checkout is credited too.
create view void_plan_private.billing_state as
  select b.*, m.seats, case when b.status = 'checkout' then b.checkout_quantity
    else void_plan_private.billing_units(m.seats + (b.pending_member is not null)::integer) end as quantity
  from void_plan_private.team_billing b
  cross join lateral (select count(*)::integer as seats from public.org_members m where m.org_id = b.org_id) m;
revoke all on void_plan_private.billing_state from public, anon, authenticated, service_role;

-- Use the same lock as sends, invite creation and remove_member. Look up
-- membership and billing in a new statement after acquiring the team lock.
create function void_plan_private.lock_billing(team uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Team billing requires read committed isolation.';
  end if;
  perform 1 from public.orgs where id = team for no key update;
end;
$$;
revoke all on function void_plan_private.lock_billing(uuid) from public, anon, authenticated, service_role;

create function public.billing_teams(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'name', o.name,
    'seats', (select count(*) from public.org_members m where m.org_id = o.id),
    'status', case when b.payer_id = p_user then b.status
      when b.org_id is not null or s.org_id is not null then 'manual' else 'free' end,
    'requests', coalesce((select jsonb_agg(jsonb_build_object('userId', r.user_id, 'name', coalesce(p.display_name, 'Someone'))
        order by r.requested_at, r.user_id)
      from void_plan_private.team_requests r join public.profiles p on p.id = r.user_id
      where r.org_id = o.id and b.payer_id = p_user), '[]'::jsonb)
  ) order by o.created_at, o.id), '[]'::jsonb)
  from public.org_members owner join public.orgs o on o.id = owner.org_id
  left join void_plan_private.team_billing b on b.org_id = o.id
  left join public.team_subscriptions s on s.org_id = o.id
  where owner.user_id = p_user and owner.role = 'owner';
$$;

create function public.billing_read(p_org uuid, p_user uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  state void_plan_private.billing_state;
begin
  select * into state from void_plan_private.billing_state where org_id = p_org;
  if p_user is not null and ((state.payer_id is not null and state.payer_id <> p_user)
    or not exists (select from public.org_members where org_id = p_org and user_id = p_user and role = 'owner')) then
    raise insufficient_privilege using message = 'Only the team’s paying owner can manage billing.';
  end if;
  if state.org_id is null then return null; end if;
  return to_jsonb(state);
end;
$$;

create function public.billing_checkout(p_org uuid, p_user uuid) returns jsonb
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
  insert into void_plan_private.team_billing (org_id, payer_id, checkout_quantity)
    select p_org, p_user, void_plan_private.billing_units(count(*)::integer)
      from public.org_members where org_id = p_org
    on conflict (org_id) do nothing;
  return public.billing_read(p_org, p_user);
end;
$$;

-- Reserve one named join while the server updates Stripe. Only a fresh
-- Stripe read matching the target can convert this reservation to access.
create function public.billing_request(p_org uuid, p_user uuid, p_member uuid, p_seats integer, p_approve boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  state void_plan_private.billing_state;
begin
  perform void_plan_private.lock_billing(p_org);
  perform 1 from void_plan_private.team_requests where org_id = p_org and user_id = p_member for update;
  select * into state from void_plan_private.billing_state where org_id = p_org;
  if p_user is null or p_user is distinct from state.payer_id
    or not exists (select from public.org_members where org_id = p_org and user_id = p_user and role = 'owner') then
    raise insufficient_privilege using message = 'Only the team’s paying owner can approve new seats.';
  end if;
  if not exists (select from void_plan_private.team_requests where org_id = p_org and user_id = p_member) then
    raise sqlstate 'PT409' using message = 'This request is no longer pending. Refresh the team.';
  end if;
  if p_approve is false then
    delete from void_plan_private.team_requests where org_id = p_org and user_id = p_member;
    return null;
  end if;
  if p_approve is null or p_seats is distinct from state.seats or state.status <> 'active' then
    raise sqlstate 'PT409' using message = 'Team membership or billing changed. Refresh before approving this seat.';
  end if;
  if state.pending_member is null then
    update void_plan_private.team_billing set pending_member = p_member, revision = revision + 1,
      operation_id = gen_random_uuid(), next_check_at = now() where org_id = p_org;
  elsif state.pending_member <> p_member then
    raise sqlstate 'PT409' using message = 'Another seat is being added. Try again after it finishes.';
  end if;
  return public.billing_read(p_org, p_user);
end;
$$;

create function public.billing_due() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(org_id order by next_check_at), '[]'::jsonb)
  from (select org_id, next_check_at from void_plan_private.team_billing
    where next_check_at <= now() order by next_check_at limit 100) due;
$$;

-- Webhooks and the sweeper both compare the *same* attempt and revision
-- they read before calling Stripe. Never resurrect an ended subscription
-- or grant access based on an older or unrelated observation.
create function public.billing_apply(p_org uuid, p_attempt uuid, p_revision integer, p_session text,
  p_customer text, p_subscription text, p_status text, p_quantity integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  state void_plan_private.billing_state;
  activate boolean;
  admit boolean;
  target integer;
begin
  perform void_plan_private.lock_billing(p_org);
  select * into state from void_plan_private.billing_state where org_id = p_org;
  if state.org_id is null or p_attempt is distinct from state.attempt_id or p_revision is distinct from state.revision
    or (state.session_id is not null and p_session is distinct from state.session_id)
    or (state.customer_id is not null and p_customer is distinct from state.customer_id)
    or (state.subscription_id is not null and p_subscription is distinct from state.subscription_id) then
    return false;
  end if;
  if p_status = 'ended' then
    delete from void_plan_private.team_billing where org_id = p_org and revision = p_revision;
    if not found then return false; end if;
    delete from public.team_subscriptions where org_id = p_org and payer_id = state.payer_id;
    return true;
  end if;
  if p_status is null or p_status not in ('checkout','active','attention') or coalesce(p_quantity, -1) < 0
    or nullif(p_session, '') is null
    or (p_status = 'checkout' and (p_customer is not null or p_subscription is not null or p_quantity <> 0))
    or (p_status <> 'checkout' and (nullif(p_customer, '') is null or nullif(p_subscription, '') is null)) then
    raise invalid_parameter_value using message = 'Invalid billing observation.';
  end if;

  target := void_plan_private.billing_units(state.seats + (state.pending_member is not null)::integer);
  activate := p_status = 'active' and p_quantity >= void_plan_private.billing_units(state.seats);
  admit := activate and state.pending_member is not null and p_quantity = target;
  if admit then
    perform 1 from void_plan_private.team_requests where org_id = p_org and user_id = state.pending_member for update;
    if not found then return false; end if;
  end if;
  update void_plan_private.team_billing set
    session_id = p_session, customer_id = p_customer, subscription_id = p_subscription,
    status = case when not activate and p_status = 'active' then 'attention' else p_status end,
    observed_quantity = p_quantity, revision = revision + 1,
    -- Keep the adjustment key through retries, retiring it when the target
    -- is confirmed. A later correction must not replay a previous response.
    operation_id = case when activate and p_quantity = target then gen_random_uuid() else operation_id end,
    next_check_at = case when p_status = 'checkout' then state.started_at + interval '1 hour'
      when activate and p_quantity <> target then now() else now() + interval '1 day' end
    where org_id = p_org and revision = p_revision;
  if not found then return false; end if;

  if activate then
    insert into public.team_subscriptions (org_id,payer_id) values (p_org,state.payer_id)
      on conflict (org_id) do nothing;
    if admit then
      insert into public.org_members (org_id,user_id,role) values (p_org,state.pending_member,'member');
    end if;
  else
    delete from public.team_subscriptions where org_id = p_org and payer_id = state.payer_id;
  end if;
  return true;
end;
$$;

revoke all on function public.billing_teams(uuid), public.billing_read(uuid,uuid), public.billing_checkout(uuid,uuid),
  public.billing_request(uuid,uuid,uuid,integer,boolean), public.billing_due(),
  public.billing_apply(uuid,uuid,integer,text,text,text,text,integer) from public, anon, authenticated, service_role;
grant execute on function public.billing_teams(uuid), public.billing_read(uuid,uuid), public.billing_checkout(uuid,uuid),
  public.billing_request(uuid,uuid,uuid,integer,boolean), public.billing_due(),
  public.billing_apply(uuid,uuid,integer,text,text,text,text,integer) to service_role;

-- Membership changes invalidate in-flight observations. Keep the payer in
-- charge until Stripe confirms cancellation. Enforce paid capacity on the
-- table too, including adds by older or alternate membership paths.
create function void_plan_private.guard_billed_team() returns trigger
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
    if (seats > 2 or bill.pending_member is not null) and
        (new.user_id is distinct from bill.pending_member or bill.status <> 'active'
         or bill.observed_quantity <> void_plan_private.billing_units(seats)) then
      raise sqlstate 'PT409' using message = 'The paying owner must approve this seat first.';
    end if;
  end if;
  update void_plan_private.team_billing set
    revision = revision + 1, operation_id = gen_random_uuid(),
    pending_member = case when tg_op = 'INSERT' then null else pending_member end,
    next_check_at = case when status <> 'checkout' and (pending_member is not null and tg_op = 'DELETE'
        or observed_quantity <> void_plan_private.billing_units(seats)) then now() else next_check_at end
    where org_id = team;
  if tg_op = 'INSERT' then
    delete from void_plan_private.team_requests where org_id = team and user_id = new.user_id;
  end if;
  return null;
end;
$$;
revoke all on function void_plan_private.guard_billed_team() from public, anon, authenticated, service_role;
create trigger guard_billed_team before delete on public.orgs
  for each row execute function void_plan_private.guard_billed_team();
create trigger guard_billed_team after insert or delete or update of org_id, user_id, role on public.org_members
  for each row execute function void_plan_private.guard_billed_team();

-- Revocation also cancels any reserved increase. If a charge raced the
-- revocation the next reconciliation will reduce the quantity again.
create function void_plan_private.revoke_team_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'org_invites' then
    delete from void_plan_private.team_requests where org_id = old.org_id;
  else
    update void_plan_private.team_billing set pending_member = null, revision = revision + 1,
      operation_id = gen_random_uuid(), next_check_at = now()
      where org_id = old.org_id and pending_member = old.user_id;
  end if;
  return null;
end;
$$;
revoke all on function void_plan_private.revoke_team_request() from public, anon, authenticated, service_role;
create trigger revoke_team_requests after update of token or delete on public.org_invites
  for each row execute function void_plan_private.revoke_team_request();
create trigger revoke_team_request after delete on void_plan_private.team_requests
  for each row execute function void_plan_private.revoke_team_request();

-- Preserve the existing call signature. No returned row means the request
-- is awaiting the paying owner's approval. Existing members can retry.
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
    if found and (state.seats >= 2 or state.pending_member is not null) then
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
notify pgrst, 'reload schema';
