-- One preference per account, private like the other profile settings. A chat may start over without changing its id.
set local lock_timeout = '5s';
alter table public.profiles add column teammate_messages text not null default 'ask'
  check (teammate_messages in ('ask', 'immediate'));
grant update (teammate_messages) on public.profiles to authenticated;
alter table public.task_chats add column conversation_id uuid;
grant insert (conversation_id), update (conversation_id) on public.task_chats to authenticated;

-- A request is addressed to the device and conversation at the time it was made. Only the task's creator
-- writes the actual transcript. The client's retry key is separate from the server-issued message id.
create table public.chat_inbox (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  org_id uuid not null,
  task_id uuid not null,
  chat_id uuid not null references public.task_chats(id) on delete cascade,
  conversation_id uuid not null,
  owner_id uuid not null,
  device_id uuid not null references public.devices(id) on delete cascade,
  sender_id uuid not null,
  text text not null check (char_length(text) between 1 and 16000 and text ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  auto_send boolean not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'delivered')),
  unique (sender_id, request_id),
  foreign key (org_id, owner_id) references public.org_members(org_id, user_id) on delete cascade,
  foreign key (org_id, sender_id) references public.org_members(org_id, user_id) on delete cascade
);
create index chat_inbox_device on public.chat_inbox(device_id, status, created_at);
create index chat_inbox_chat on public.chat_inbox(chat_id, created_at);
create index chat_inbox_owner on public.chat_inbox(org_id, owner_id);
create index chat_inbox_sender on public.chat_inbox(org_id, sender_id);
create index chat_inbox_task on public.chat_inbox(task_id) where status in ('pending', 'accepted');
alter table public.chat_inbox enable row level security;
revoke all on public.chat_inbox from public, anon, authenticated;
grant select on public.chat_inbox to authenticated;
create policy "Requests: just the two people, while shared" on public.chat_inbox for select to authenticated using (
  (select auth.uid()) in (sender_id, owner_id) and exists (
    select 1 from public.tasks t join public.projects p on p.id = t.project_id
    where t.id = chat_inbox.task_id and t.device_id = chat_inbox.device_id and t.deleted_at is null and p.removed_at is null
  )
);
alter publication supabase_realtime add table public.chat_inbox;
create trigger meter_inserts after insert on public.chat_inbox referencing new table as changed_rows
  for each statement execute function void_access.meter_changes();
create trigger meter_updates after update on public.chat_inbox referencing old table as previous_rows new table as changed_rows
  for each statement execute function void_access.meter_changes();

-- Keep the privileged code outside the API. Lock the route and both memberships while sending or claiming.
create schema void_chat_private;
revoke all on schema void_chat_private from public, anon, authenticated, service_role;
grant usage on schema void_chat_private to authenticated;

create function void_chat_private.send_chat_message(chat uuid, body text, retry uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  target record;
  sent uuid;
  seats integer;
begin
  if retry is null or body is null or char_length(body) not between 1 and 16000 or body !~ '[^[:space:]]' then
    raise exception 'Enter a message of up to 16,000 characters.' using errcode = '22023';
  end if;
  select t.id, t.org_id, t.creator_id, t.device_id, coalesce(c.conversation_id, c.id) as conversation,
         pref.teammate_messages = 'immediate' as auto_send into target
    from public.task_chats c join public.tasks t on t.id = c.task_id
    join public.projects p on p.id = t.project_id
    join public.devices d on d.id = t.device_id and d.user_id = t.creator_id
    join public.profiles pref on pref.id = t.creator_id
    join public.org_members host on host.org_id = t.org_id and host.user_id = t.creator_id
    join public.org_members sender on sender.org_id = t.org_id and sender.user_id = me
    where c.id = chat and t.deleted_at is null and p.removed_at is null and me <> t.creator_id
    for share;
  if not found then
    raise exception 'This team chat is unavailable.' using errcode = '42501';
  end if;
  -- Take the team lock before metering the write, in the same order as other reservations.
  perform void_plan_private.lock_sends(target.org_id);
  insert into public.chat_inbox(request_id, org_id, task_id, chat_id, conversation_id, owner_id, device_id, sender_id, text, auto_send)
    values (retry, target.org_id, target.id, chat, target.conversation, target.creator_id, target.device_id, me, body, target.auto_send)
    on conflict (sender_id, request_id) do nothing returning id into sent;
  if sent is null then
    select id into sent from public.chat_inbox i
      where i.sender_id = me and i.request_id = retry and i.chat_id = chat and i.text = body;
    if not found then
      raise exception 'Message request already used.' using errcode = '22023';
    end if;
  else
    -- The sender has shared this text with a teammate, even if the request is later declined.
    -- Refusal rolls back the inbox row too. Use the server id so a previously used id can't evade the limit.
    seats := void_plan_private.reserve_team_message(target.org_id, sent::text);
    if seats > 0 then
      raise sqlstate 'PT402' using message = 'Free message limit reached', detail = seats::text;
    end if;
  end if;
  return sent;
end;
$$;

-- Accept before writing to local storage. A crash between saving and acknowledging can safely retry by inbox id.
-- Changing Ask to Immediate never auto-accepts previous requests. Changing back takes effect at the next claim.
create function void_chat_private.respond_chat_message(ticket uuid, device uuid, decision text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  current_status text;
  automatic boolean;
  next_status text;
begin
  select i.status, i.auto_send and pref.teammate_messages = 'immediate' into current_status, automatic
    from public.chat_inbox i join public.task_chats c on c.id = i.chat_id
    join public.tasks t on t.id = c.task_id
    join public.projects p on p.id = t.project_id
    join public.devices d on d.id = t.device_id and d.user_id = me
    join public.profiles pref on pref.id = me
    join public.org_members host on host.org_id = t.org_id and host.user_id = me
    join public.org_members sender on sender.org_id = t.org_id and sender.user_id = i.sender_id
    where i.id = ticket and i.device_id = device and t.device_id = device and t.creator_id = me
      and t.deleted_at is null and p.removed_at is null and i.conversation_id = coalesce(c.conversation_id, c.id)
    for share of t, c, p, d, pref, host, sender for update of i;
  if not found or (decision = 'auto' and not automatic) then
    raise exception 'This message can’t be delivered.' using errcode = '42501';
  end if;
  next_status := case
    when decision in ('accept', 'auto') and current_status in ('pending', 'accepted') then 'accepted'
    when decision = 'decline' and current_status in ('pending', 'declined') then 'declined'
    when decision = 'deliver' and current_status in ('accepted', 'delivered') then 'delivered'
  end;
  if next_status is null then
    raise exception 'Invalid message decision.' using errcode = '22023';
  end if;
  if next_status <> current_status then
    update public.chat_inbox set status = next_status where id = ticket;
  end if;
end;
$$;

create function public.send_chat_message(chat uuid, body text, request_id uuid)
returns uuid language sql security invoker set search_path = '' as $$
  select void_chat_private.send_chat_message(chat, body, request_id);
$$;
create function public.respond_chat_message(request_id uuid, device uuid, decision text)
returns void language sql security invoker set search_path = '' as $$
  select void_chat_private.respond_chat_message(request_id, device, decision);
$$;
revoke execute on function public.send_chat_message(uuid, text, uuid), public.respond_chat_message(uuid, uuid, text),
  void_chat_private.send_chat_message(uuid, text, uuid), void_chat_private.respond_chat_message(uuid, uuid, text) from public, anon, service_role;
grant execute on function public.send_chat_message(uuid, text, uuid), public.respond_chat_message(uuid, uuid, text),
  void_chat_private.send_chat_message(uuid, text, uuid), void_chat_private.respond_chat_message(uuid, uuid, text) to authenticated;

-- A reset or transfer must not let an earlier request run, even if the device changes back.
create function void_chat_private.close_requests() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'task_chats' then
    update public.chat_inbox set status = 'declined' where chat_id = old.id and status in ('pending', 'accepted');
  else
    update public.chat_inbox set status = 'declined' where task_id = old.id and status in ('pending', 'accepted');
  end if;
  return new;
end;
$$;
revoke execute on function void_chat_private.close_requests() from public, anon, authenticated, service_role;
create trigger chat_reset after update of conversation_id on public.task_chats for each row
  when (coalesce(old.conversation_id, old.id) <> coalesce(new.conversation_id, new.id)) execute function void_chat_private.close_requests();
create trigger task_moved after update of device_id, deleted_at on public.tasks for each row
  when (old.device_id is distinct from new.device_id or new.deleted_at is not null) execute function void_chat_private.close_requests();

-- Old clients and historical rows may have no attribution. The uploader is the host, so a teammate's
-- identity must be backed by their original, accepted text. A fork copies the same item within a task.
alter table public.messages add column sender_id uuid, add column inbox_id uuid, add column is_app boolean not null default false;
grant insert (sender_id, inbox_id, is_app), update (sender_id, inbox_id, is_app) on public.messages to authenticated;

create function void_chat_private.check_message_sender() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  item public.chat_inbox;
  words text;
begin
  -- An older client can resend the row, and a sender can leave the team (removing their inbox
  -- request). Preserve the already verified author when syncing a message's new position.
  if tg_op = 'UPDATE' and old.inbox_id is not null then
    if new.parts is distinct from old.parts or new.role is distinct from old.role or new.is_app
      or (new.inbox_id is not null and new.inbox_id <> old.inbox_id)
      or (new.sender_id is not null and new.sender_id <> old.sender_id) then
      raise exception 'A teammate’s message can’t be changed.' using errcode = '42501';
    end if;
    new.inbox_id := old.inbox_id;
    new.sender_id := old.sender_id;
    return new;
  end if;
  if new.inbox_id is not null then
    select i.* into item from public.chat_inbox i join public.task_chats c on c.task_id = i.task_id
      where c.id = new.chat_id and i.id = new.inbox_id and i.owner_id = me;
    if not found then
      -- Sharing a task again, after the original request was removed, cannot prove authorship.
      new.inbox_id := null;
      new.sender_id := null;
    else
      words := new.parts #>> '{0,text}';
      if item.status not in ('accepted', 'delivered') or item.sender_id is distinct from new.sender_id
        or new.role <> 'user' or new.is_app
        or new.parts is distinct from jsonb_build_array(jsonb_build_object('type', 'text', 'text', words))
        or (words is distinct from item.text and regexp_replace(words, '^\[text [1-9][0-9]*\] ', '') is distinct from item.text) then
        raise exception 'Invalid teammate attribution.' using errcode = '42501';
      end if;
    end if;
  elsif new.sender_id is not null and (new.sender_id is distinct from me or new.role <> 'user' or new.is_app) then
    raise exception 'Invalid message sender.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function void_chat_private.check_message_sender() from public, anon, authenticated, service_role;
create trigger message_sender before insert or update on public.messages for each row execute function void_chat_private.check_message_sender();

-- Preserve the existing publication guard for ordinary rows. A verified inbox item has already
-- consumed the sender's slot. Its host can publish it once, even if it took the last slot. A fork
-- can copy it with a new id while sync is enabled, without charging another human send.
create function void_chat_private.publish_inbox_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  team uuid;
  seats integer;
begin
  if auth.uid() is null then return null; end if;
  if tg_op = 'UPDATE' and (old.seq, old.role, old.parts, old.done, old.created_at)
      is not distinct from (new.seq, new.role, new.parts, new.done, new.created_at) then
    return null;
  end if;
  select t.org_id into strict team from public.task_chats c join public.tasks t on t.id = c.task_id where c.id = new.chat_id;
  perform void_plan_private.lock_sends(team);
  if tg_op = 'INSERT' and new.id = new.inbox_id::text then
    update void_plan_private.team_sends s set published = true
      where s.org_id = team and s.sender_id = new.sender_id and s.message_id = new.id and not s.published;
    if found then return null; end if;
  end if;
  seats := void_plan_private.team_sync_limit(team);
  if seats > 0 then
    raise sqlstate 'PT402' using message = 'Free message limit reached', detail = seats::text;
  end if;
  return null;
end;
$$;
revoke all on function void_chat_private.publish_inbox_message() from public, anon, authenticated, service_role;
drop trigger guard_message_sync on public.messages;
create trigger guard_message_sync after insert or update on public.messages
  for each row when (new.inbox_id is null) execute function void_plan_private.guard_message_sync();
create trigger guard_inbox_sync after insert or update on public.messages
  for each row when (new.inbox_id is not null) execute function void_chat_private.publish_inbox_message();

notify pgrst, 'reload schema';
