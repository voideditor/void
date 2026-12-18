-- Teams. People see "team", never "org": the tables and functions keep their names (orgs, org_members, *_org), but what
-- they say to people says team. An account starts as the owner of its own team, "<first name>’s team" (not a personal
-- account); its owners rename it; anyone signed in can make another (Settings › Team), as its owner. Invite links, as
-- before, join the team they're for, as a member.

-- ---- a new account's team: "<first name>’s team"
create or replace function public.own_org_name(person text) returns text language sql immutable set search_path = '' as $$
  select left(coalesce(nullif(split_part(btrim(person), ' ', 1), ''), 'Our'), 90) || '’s team';
$$;

-- Teams still named as they were made, "<name>’s org": "<first name>’s team".
update public.orgs o set name = public.own_org_name(left(o.name, char_length(o.name) - char_length('’s org')))
where o.name like '%’s org' and char_length(o.name) > char_length('’s org');

-- ---- another team, its maker its owner: its id
create function public.create_team(name text) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  team uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to make a team.' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(create_team.name)), 0) not between 1 and 100 then
    raise exception 'A team’s name is 1 to 100 characters.';
  end if;
  insert into public.orgs (name, created_by) values (btrim(create_team.name), (select auth.uid())) returning id into team;
  insert into public.org_members (org_id, user_id, role) values (team, (select auth.uid()), 'owner');
  return team;
end;
$$;

-- ---- as before, saying team
create or replace function public.invite_link(org uuid) returns text language plpgsql security definer set search_path = '' as $$
declare
  link text;
begin
  if not public.is_org_member(org) then
    raise exception 'You’re not in that team.' using errcode = '42501';
  end if;
  insert into public.org_invites (org_id, token, created_by) values (org, encode(extensions.gen_random_bytes(16), 'hex'), (select auth.uid()))
    on conflict (org_id) do nothing;
  select i.token into link from public.org_invites i where i.org_id = org;
  return link;
end;
$$;

create or replace function public.reset_invite(org uuid) returns text language plpgsql security definer set search_path = '' as $$
declare
  link text;
begin
  if not public.is_org_owner(org) then
    raise exception 'Only the team’s owners can reset its invite link.' using errcode = '42501';
  end if;
  insert into public.org_invites (org_id, token, created_by) values (org, encode(extensions.gen_random_bytes(16), 'hex'), (select auth.uid()))
    on conflict (org_id) do update set token = excluded.token, created_by = excluded.created_by, created_at = now()
    returning token into link;
  return link;
end;
$$;

create or replace function public.accept_invite(token text) returns table (org_id uuid, org_name text) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  joining uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to join a team.' using errcode = '42501';
  end if;
  select i.org_id into joining from public.org_invites i where i.token = lower(btrim(accept_invite.token));
  if joining is null then
    raise exception 'That invite link isn’t one, or has been reset: ask for a new one.';
  end if;
  insert into public.org_members (org_id, user_id, role) values (joining, (select auth.uid()), 'member') on conflict do nothing;
  return query select o.id, o.name from public.orgs o where o.id = joining;
end;
$$;

create or replace function public.leave_org(org uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_member(org) then
    raise exception 'You’re not in that team.' using errcode = '42501';
  end if;
  if public.is_org_owner(org) and not exists (select 1 from public.org_members m where m.org_id = org and m.role = 'owner' and m.user_id <> (select auth.uid())) then
    raise exception 'You’re the team’s only owner, so you can’t leave it.';
  end if;
  delete from public.org_members m where m.org_id = org and m.user_id = (select auth.uid());
end;
$$;

create or replace function public.remove_member(org uuid, person uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_owner(org) then
    raise exception 'Only the team’s owners can remove people from it.' using errcode = '42501';
  end if;
  if person = (select auth.uid()) then
    raise exception 'You can’t remove yourself: leave the team instead.';
  end if;
  delete from public.org_members m where m.org_id = org and m.user_id = person;
  update public.org_invites i set token = encode(extensions.gen_random_bytes(16), 'hex'), created_by = (select auth.uid()), created_at = now()
    where i.org_id = org;
end;
$$;

create or replace function public.rename_org(org uuid, name text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_owner(org) then
    raise exception 'Only the team’s owners can rename it.' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(rename_org.name)), 0) not between 1 and 100 then
    raise exception 'A team’s name is 1 to 100 characters.';
  end if;
  update public.orgs o set name = btrim(rename_org.name) where o.id = org;
end;
$$;

-- ---- who calls what: the app, signed in
revoke execute on function public.create_team(text) from public, anon;
grant execute on function public.create_team(text) to authenticated;
