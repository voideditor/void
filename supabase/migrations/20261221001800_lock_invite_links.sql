-- A team's owners can lock its invite link: while it's locked, nobody new joins with it, and unlocking makes the
-- same link work again. Kept on the team, not the link, so removing a member (which deletes the link) keeps it locked.
alter table public.orgs add column invite_locked boolean not null default false;

-- Under the team lock, as invite_link and remove_member take it: an accept already waiting on it reads the new state.
create function void_access.lock_invite(org uuid, locked boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.orgs o where o.id = org and void_access.is_org_owner(org) for no key update;
  if not found or not void_access.is_org_owner(org) then
    raise exception 'Only the team’s owners can lock or unlock its invite link.' using errcode = '42501';
  end if;
  update public.orgs o set invite_locked = lock_invite.locked where o.id = org;
  return lock_invite.locked;
end;
$$;
revoke all on function void_access.lock_invite(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function void_access.lock_invite(uuid, boolean) to authenticated;

create function public.lock_invite(org uuid, locked boolean) returns boolean
language sql volatile security invoker set search_path = '' as $$ select void_access.lock_invite($1, $2) $$;
revoke all on function public.lock_invite(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.lock_invite(uuid, boolean) to authenticated;

-- A locked link shows no team before sign-in: the join page says it's unavailable.
create or replace function void_access.invite_team_name(token text) returns text
language sql stable strict security definer set search_path = '' as $$
  select o.name from public.org_invites i join public.orgs o on o.id = i.org_id
  where i.token = case when octet_length($1) <= 128 then lower(btrim($1)) end
    and i.token collate "C" ~ '^[0-9a-f]{32}$'
    and not o.invite_locked;
$$;

-- As 20261218080001_first_team_seat_free.sql, refusing a locked link to anyone not in the team yet. lock_billing takes
-- the team lock lock_invite takes, so the lock is read after any lock or unlock that got there first.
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
    if (select o.invite_locked from public.orgs o where o.id = joining) then
      raise exception 'That invite link is locked. Ask the team to unlock it.';
    end if;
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

notify pgrst, 'reload schema';
