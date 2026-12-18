-- One row per active Team subscription. Billing adds/removes it with the service role.
-- Everyone on that team can send, and its payer can create more teams.
create table public.team_subscriptions (
  org_id uuid primary key references public.orgs (id) on delete cascade,
  payer_id uuid not null references auth.users (id) on delete cascade
);
create index team_subscriptions_payer on public.team_subscriptions (payer_id);
alter table public.team_subscriptions enable row level security;
revoke all on public.team_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on public.team_subscriptions to service_role;

create schema void_plan_private;
revoke all on schema void_plan_private from public, anon, authenticated, service_role;
grant usage on schema void_plan_private to authenticated;

-- Reserve before the local model starts. Transcript sync happens later, retries upserts, and
-- deletes tasks when they're archived or made private. Keep only the IDs needed for retries.
create table void_plan_private.team_sends (
  org_id uuid not null references public.orgs (id) on delete cascade,
  sender_id uuid not null references auth.users (id) on delete cascade,
  message_id text not null,
  primary key (org_id, sender_id, message_id)
);
revoke all on void_plan_private.team_sends from public, anon, authenticated, service_role;

-- Only the task creator could write these chats. Skip unstarted backlog drafts, app-generated
-- records and spec actions recognizable in older transcripts. Attachments precede the text.
insert into void_plan_private.team_sends (org_id, sender_id, message_id)
select t.org_id, t.creator_id, m.id
from public.messages m
join public.task_chats c on c.id = m.chat_id
join public.tasks t on t.id = c.task_id
where t.status <> 'unassigned' and m.role = 'user' and coalesce(m.parts -> -1 ->> 'text', '') !~
  '^\[(agent report|terminal)\] |^\[(revoke|unrevoke|done|undone) [0-9]+\]$';

-- Zero means accepted. On a block, return today's actual seat count for the upgrade prompt.
create function void_plan_private.reserve_team_message(org uuid, message_id text) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if coalesce(char_length(btrim(message_id)), 0) = 0 or char_length(message_id) > 200 then
    raise exception 'Invalid message ID.' using errcode = '22023';
  end if;

  -- Serialize across devices and tasks. Check the committed usage in a fresh query after the lock.
  perform 1 from public.orgs o join public.org_members m on m.org_id = o.id
    where o.id = org and m.user_id = me for share of m for no key update of o;
  if not found then
    raise exception 'You’re not in that team.' using errcode = '42501';
  end if;
  if exists (select 1 from void_plan_private.team_sends s
      where s.org_id = org and s.sender_id = me and s.message_id = reserve_team_message.message_id) then
    return 0;
  end if;

  -- The message that first satisfies both conditions is allowed. Read at most ten IDs
  -- and the two ends of the sender index, even for a long-running solo user.
  if not exists (select 1 from public.team_subscriptions p where p.org_id = org)
    and exists (select 1 from void_plan_private.team_sends s where s.org_id = org offset 9)
    and (select s.sender_id from void_plan_private.team_sends s where s.org_id = org order by s.sender_id limit 1)
     <> (select s.sender_id from void_plan_private.team_sends s where s.org_id = org order by s.sender_id desc limit 1)
  then
    return (select count(*)::integer from public.org_members m where m.org_id = org);
  end if;

  insert into void_plan_private.team_sends values (org, me, message_id);
  return 0;
end;
$$;

create function public.reserve_team_message(org uuid, message_id text) returns integer
language sql security invoker set search_path = '' as $$
  select void_plan_private.reserve_team_message(org, message_id);
$$;
revoke execute on function public.reserve_team_message(uuid, text), void_plan_private.reserve_team_message(uuid, text)
  from public, anon, service_role;
grant execute on function public.reserve_team_message(uuid, text), void_plan_private.reserve_team_message(uuid, text)
  to authenticated;

-- A user's initial team counts. Joining a team doesn't. Deleting a team frees a slot.
create index orgs_created_by on public.orgs (created_by);
create or replace function public.create_team(name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  team uuid;
  made integer;
begin
  -- Serialize creation per account so concurrent requests can't both claim the last slot.
  perform 1 from public.profiles p where p.id = me for no key update;
  if not found then
    raise exception 'Sign in to make a team.' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(create_team.name)), 0) not between 1 and 100 then
    raise exception 'A team’s name is 1 to 100 characters.';
  end if;
  select count(*) into made from public.orgs o where o.created_by = me;
  if exists (select 1 from public.team_subscriptions p where p.payer_id = me) then
    if made >= 100 then
      raise exception 'Contact support to create more teams.' using errcode = 'PT429';
    end if;
  elsif made >= 2 then
    raise exception 'Free accounts can create two teams. Upgrade to Team to create more.' using errcode = 'PT402';
  end if;
  insert into public.orgs (name, created_by) values (btrim(create_team.name), me) returning id into team;
  insert into public.org_members (org_id, user_id, role) values (team, me, 'owner');
  return team;
end;
$$;
