-- The starter team counts. Membership in someone else's team is free, and
-- deleting a team opens a slot. Existing teams, including any over 20, stay.
create or replace function void_access.create_team(name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  team uuid;
begin
  -- Serialize the last slot across devices. Count in a fresh statement
  -- after acquiring the lock so we see the previous creator's commit.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Team creation requires read committed isolation.';
  end if;
  perform 1 from public.profiles p where p.id = me for no key update;
  if not found then
    raise insufficient_privilege using message = 'Sign in to make a team.';
  end if;
  if coalesce(char_length(btrim(create_team.name)), 0) not between 1 and 100 then
    raise exception 'A team’s name is 1 to 100 characters.';
  end if;
  if (select count(*) from public.orgs o where o.created_by = me) >= 20 then
    raise sqlstate 'PT409' using message = 'You can create up to 20 teams.';
  end if;

  -- The existing insert meters enforce the separate daily write limits.
  insert into public.orgs (name, created_by) values (btrim(create_team.name), me) returning id into team;
  insert into public.org_members (org_id, user_id, role) values (team, me, 'owner');
  return team;
end;
$$;

-- Earlier installations put create_team in one of two private schemas,
-- depending on whether team_plans or database_guardrails was applied first.
create or replace function public.create_team(name text) returns uuid
language sql security invoker set search_path = '' as $$
  select void_access.create_team($1);
$$;
revoke all on function public.create_team(text), void_access.create_team(text) from public, anon, authenticated, service_role;
grant execute on function public.create_team(text), void_access.create_team(text) to authenticated;
drop function if exists void_plan_private.create_team(text);

notify pgrst, 'reload schema';
