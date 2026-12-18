-- Team plans limit publication, never the local AI. A send can arrive by RPC
-- before its transcript, or directly from a client that hasn't reserved yet.
set local lock_timeout = '5s';
lock table public.messages in share row exclusive mode;

-- One grant can publish once. Keep this bit even after a task is unshared,
-- archived, or edited. The ledger still contains no message content.
alter table void_plan_private.team_sends add column published boolean not null default false;

create function void_plan_private.human_message(task_status text, message_role text, parts jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select task_status <> 'unassigned' and message_role = 'user'
    and coalesce(parts -> -1 ->> 'text', '') !~ '^\[(agent report|terminal)\] |^\[(revoke|unrevoke|done|undone) [0-9]+\]$';
$$;
revoke all on function void_plan_private.human_message(text,text,jsonb) from public, anon, authenticated, service_role;

-- Include direct uploads since team_plans, marking existing publications as
-- spent. Pending reservations, including private sends, have no public row.
insert into void_plan_private.team_sends (org_id, sender_id, message_id, published)
select t.org_id, t.creator_id, m.id, true
from public.messages m
join public.task_chats c on c.id = m.chat_id
join public.tasks t on t.id = c.task_id
where void_plan_private.human_message(t.status, m.role, m.parts)
   or exists (select from void_plan_private.team_sends s
     where s.org_id = t.org_id and s.sender_id = t.creator_id and s.message_id = m.id)
on conflict (org_id, sender_id, message_id) do update set published = true;

-- All grant and publication checks use the same transaction lock. Read usage
-- in a fresh statement after any wait for a concurrent writer.
create function void_plan_private.lock_sends(org uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Team message sync requires read committed isolation.';
  end if;
  perform 1 from public.orgs o join public.org_members m on m.org_id = o.id
    where o.id = org and m.user_id = auth.uid() for share of m for no key update of o;
  if not found then raise insufficient_privilege using message = 'You’re not in that team.'; end if;
end;
$$;
revoke all on function void_plan_private.lock_sends(uuid) from public, anon, authenticated, service_role;

-- How many more distinct IDs this sender may claim. NULL is unlimited. Probe
-- the two ends of the sender index and at most ten rows even on large teams.
create function void_plan_private.remaining_sends(org uuid) returns integer
language plpgsql stable set search_path = '' as $$
declare
  first_sender uuid;
  last_sender uuid;
  used integer;
begin
  if exists (select from public.team_subscriptions p where p.org_id = org) then return null; end if;
  select s.sender_id into first_sender from void_plan_private.team_sends s
    where s.org_id = org order by s.sender_id limit 1;
  if not found then return null; end if;
  select s.sender_id into last_sender from void_plan_private.team_sends s
    where s.org_id = org order by s.sender_id desc limit 1;
  if first_sender = last_sender and first_sender = auth.uid() then return null; end if;
  select count(*) into used from (select from void_plan_private.team_sends s where s.org_id = org limit 10) numbered;
  -- A second person's first send always goes through, even after ten solo sends.
  return greatest(10 - used, case when first_sender = last_sender then 1 else 0 end);
end;
$$;
revoke all on function void_plan_private.remaining_sends(uuid) from public, anon, authenticated, service_role;

-- Read-only status for retrying a paused sync. No caller can enumerate teams or
-- see who paid. A positive result is the current member count, including readers.
create function void_plan_private.team_sync_limit(org uuid) returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select from public.org_members m where m.org_id = org and m.user_id = auth.uid()) then
    raise insufficient_privilege using message = 'You’re not in that team.';
  end if;
  if void_plan_private.remaining_sends(org) = 0 then
    return (select count(*)::integer from public.org_members m where m.org_id = org);
  end if;
  return 0;
end;
$$;

create function public.team_sync_limit(org uuid) returns integer
language sql stable security invoker set search_path = '' as $$
  select void_plan_private.team_sync_limit(org);
$$;
revoke all on function public.team_sync_limit(uuid), void_plan_private.team_sync_limit(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.team_sync_limit(uuid), void_plan_private.team_sync_limit(uuid) to authenticated;

-- Admit the longest eligible prefix in order. Repeated IDs consume no slot,
-- even within one request. Return the resulting status, including when the
-- final ID itself reached the limit. One insert meters the actual new IDs.
create function void_plan_private.reserve_team_messages(org uuid, message_ids text[])
returns table(accepted integer, seats integer)
language plpgsql security definer set search_path = '' as $$
declare
  slots integer;
begin
  if coalesce(cardinality(message_ids), 0) not between 1 and 100 or array_ndims(message_ids) <> 1 then
    raise exception 'Send between 1 and 100 message IDs.' using errcode = '22023';
  end if;
  if exists (select from unnest(message_ids) id where coalesce(char_length(btrim(id)), 0) = 0 or char_length(id) > 200) then
    raise exception 'Invalid message ID.' using errcode = '22023';
  end if;
  perform void_plan_private.lock_sends(org);
  slots := void_plan_private.remaining_sends(org);
  if slots is not null then
    select min(i.pos)::integer - 1 into accepted
    from unnest(message_ids) with ordinality i(id, pos)
    where not exists (select from void_plan_private.team_sends s
      where s.org_id = org and s.sender_id = auth.uid() and s.message_id = i.id)
    group by i.id order by min(i.pos) offset slots limit 1;
  end if;
  accepted := coalesce(accepted, cardinality(message_ids));
  if accepted > 0 then
    -- A backlog draft may already be shared when its first send is reserved.
    insert into void_plan_private.team_sends (org_id, sender_id, message_id, published)
      select org, auth.uid(), i.id, exists (select from public.messages m where m.id = i.id)
      from unnest(message_ids) with ordinality i(id, pos) where i.pos <= accepted
      on conflict (org_id, sender_id, message_id) do nothing;
  end if;
  seats := void_plan_private.team_sync_limit(org);
  return next;
end;
$$;

create function public.reserve_team_messages(org uuid, message_ids text[])
returns table(accepted integer, seats integer)
language sql security invoker set search_path = '' as $$
  select * from void_plan_private.reserve_team_messages(org, message_ids);
$$;
revoke all on function public.reserve_team_messages(uuid,text[]), void_plan_private.reserve_team_messages(uuid,text[])
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_team_messages(uuid,text[]), void_plan_private.reserve_team_messages(uuid,text[]) to authenticated;

-- Older clients expect zero for a successful grant, even at the boundary.
create or replace function void_plan_private.reserve_team_message(org uuid, message_id text) returns integer
language sql security definer set search_path = '' as $$
  select case when accepted = 1 then 0 else seats end
  from void_plan_private.reserve_team_messages(org, array[message_id]);
$$;

-- AFTER row triggers see the final action of an upsert after RLS. A client
-- cannot use a different role, replace old text, or recycle a deleted ID to
-- publish while paused. Unchanged replays, reads and deletes remain available.
create function void_plan_private.guard_message_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  team uuid;
  task_status text;
  seats integer;
  me uuid := auth.uid();
begin
  if me is null then return null; end if;
  if tg_op = 'UPDATE' and (old.seq, old.role, old.parts, old.done, old.created_at)
      is not distinct from (new.seq, new.role, new.parts, new.done, new.created_at) then
    return null;
  end if;

  select t.org_id, t.status into strict team, task_status
    from public.task_chats c join public.tasks t on t.id = c.task_id where c.id = new.chat_id;
  perform void_plan_private.lock_sends(team);
  seats := void_plan_private.team_sync_limit(team);
  if seats > 0 then
    if tg_op = 'INSERT' and new.role = 'user' then
      update void_plan_private.team_sends s set published = true
        where s.org_id = team and s.sender_id = me and s.message_id = new.id and not s.published;
      if found then return null; end if;
    end if;
    raise sqlstate 'PT402' using message = 'Free message limit reached', detail = seats::text;
  end if;

  if void_plan_private.human_message(task_status, new.role, new.parts) then
    insert into void_plan_private.team_sends as s (org_id, sender_id, message_id, published)
      values (team, me, new.id, true)
      on conflict (org_id, sender_id, message_id) do update set published = true where not s.published;
  else
    update void_plan_private.team_sends s set published = true
      where s.org_id = team and s.sender_id = me and s.message_id = new.id and not s.published;
  end if;
  return null;
end;
$$;
revoke all on function void_plan_private.guard_message_sync() from public, anon, authenticated, service_role;
create trigger guard_message_sync after insert or update on public.messages
  for each row execute function void_plan_private.guard_message_sync();

notify pgrst, 'reload schema';
