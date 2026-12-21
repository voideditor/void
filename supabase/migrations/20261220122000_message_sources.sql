-- A link to another shared chat is resolved with the viewer’s current team access.
-- Source IDs are server-owned. Clients can still read and publish older messages.
set local lock_timeout = '2s';
alter table public.chat_inbox add column source_chat_id uuid;
alter table public.messages add column source_chat_id uuid;

create function void_chat_private.send_chat_message(chat uuid, body text, retry uuid, via_agent boolean,
  expected_owner uuid, expected_conversation uuid, expected_device uuid, source_chat uuid, source_conversation uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  target record;
  source_id uuid;
  sent uuid;
  seats integer;
begin
  if retry is null or body is null or char_length(body) not between 1 and 16000 or body !~ '[^[:space:]]' then
    raise exception 'Enter a message of up to 16,000 characters.' using errcode = '22023';
  end if;
  select t.id, t.org_id, t.creator_id, t.device_id, coalesce(c.conversation_id, c.id) as conversation,
         me = t.creator_id or pref.teammate_messages = 'immediate' as auto_send into target
    from public.task_chats c join public.tasks t on t.id = c.task_id
    join public.projects p on p.id = t.project_id
    join public.devices d on d.id = t.device_id and d.user_id = t.creator_id
    join public.profiles pref on pref.id = t.creator_id
    join public.org_members host on host.org_id = t.org_id and host.user_id = t.creator_id
    join public.org_members sender on sender.org_id = t.org_id and sender.user_id = me
    where c.id = chat and t.deleted_at is null and p.removed_at is null
      and ((not via_agent and me <> t.creator_id) or
        (via_agent and t.status <> 'unassigned' and t.creator_id = expected_owner
          and coalesce(c.conversation_id, c.id) = expected_conversation and t.device_id = expected_device))
    for share;
  if not found then
    raise exception 'This team chat is unavailable.' using errcode = '42501';
  end if;
  -- Never store a client-supplied name. A source absent from the current shared
  -- tasks (including a private, stale or cross-team chat) gets no link.
  if via_agent and source_chat is not null then
    select c.id into source_id
      from public.task_chats c join public.tasks t on t.id = c.task_id
      join public.projects p on p.id = t.project_id and p.org_id = t.org_id
      where c.id = source_chat and coalesce(c.conversation_id, c.id) = source_conversation
        and t.org_id = target.org_id and t.creator_id = me and t.status <> 'unassigned'
        and t.deleted_at is null and p.removed_at is null
      for share;
  end if;

  perform void_plan_private.lock_sends(target.org_id);
  insert into public.chat_inbox(request_id, org_id, task_id, chat_id, conversation_id, owner_id, device_id, sender_id, text, auto_send, via_chat, source_chat_id)
    values (retry, target.org_id, target.id, chat, target.conversation, target.creator_id, target.device_id, me, body, target.auto_send, via_agent, source_id)
    on conflict (sender_id, request_id) do nothing returning id into sent;
  if sent is null then
    select i.id into sent from public.chat_inbox i
      where i.sender_id = me and i.request_id = retry and i.chat_id = chat and i.text = body and i.via_chat = via_agent
        and (i.source_chat_id is null or i.source_chat_id = source_chat)
        and (not via_agent or (i.owner_id, i.conversation_id, i.device_id) = (expected_owner, expected_conversation, expected_device));
    if not found then
      raise exception 'Message request already used.' using errcode = '22023';
    end if;
  else
    -- Charge the server-issued ID once, even if declined. Refusal rolls back the inbox row too.
    seats := void_plan_private.reserve_team_message(target.org_id, sent::text);
    if seats > 0 then
      raise sqlstate 'PT402' using message = 'Free message limit reached', detail = seats::text;
    end if;
  end if;
  return sent;
end;
$$;

-- Route the existing human and agent entry points through the same checks.
create or replace function void_chat_private.send_chat_message(chat uuid, body text, retry uuid, via_agent boolean,
  expected_owner uuid, expected_conversation uuid, expected_device uuid)
returns uuid language sql security invoker set search_path = '' as $$
  select void_chat_private.send_chat_message(chat, body, retry, via_agent, expected_owner, expected_conversation, expected_device, null, null);
$$;

create function public.send_chat_message(chat uuid, body text, request_id uuid,
  expected_owner uuid, expected_conversation uuid, expected_device uuid, source_chat uuid, source_conversation uuid)
returns uuid language sql security invoker set search_path = '' as $$
  select void_chat_private.send_chat_message(chat, body, request_id, true, expected_owner, expected_conversation, expected_device, source_chat, source_conversation);
$$;
revoke execute on function public.send_chat_message(uuid,text,uuid,uuid,uuid,uuid,uuid,uuid),
  void_chat_private.send_chat_message(uuid,text,uuid,boolean,uuid,uuid,uuid,uuid,uuid) from public, anon, service_role;
grant execute on function public.send_chat_message(uuid,text,uuid,uuid,uuid,uuid,uuid,uuid),
  void_chat_private.send_chat_message(uuid,text,uuid,boolean,uuid,uuid,uuid,uuid,uuid) to authenticated;

-- Copy the verified attribution into the shared transcript even on older hosts.
create or replace function void_chat_private.check_message_sender() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  item public.chat_inbox;
  words text;
begin
  -- Preserve verified attribution on replay, even after the sender leaves.
  if tg_op = 'UPDATE' and old.inbox_id is not null then
    if new.parts is distinct from old.parts or new.role is distinct from old.role or new.is_app
      or (new.inbox_id is not null and new.inbox_id <> old.inbox_id)
      or (new.sender_id is not null and new.sender_id <> old.sender_id) then
      raise exception 'A teammate’s message can’t be changed.' using errcode = '42501';
    end if;
    new.inbox_id := old.inbox_id;
    new.sender_id := old.sender_id;
    new.via_chat := old.via_chat;
    new.source_chat_id := old.source_chat_id;
    return new;
  end if;
  new.source_chat_id := null;
  if new.inbox_id is not null then
    select i.* into item from public.chat_inbox i join public.task_chats c on c.task_id = i.task_id
      where c.id = new.chat_id and i.id = new.inbox_id and i.owner_id = me;
    if not found then
      -- Sharing again after the request was removed cannot prove authorship.
      new.inbox_id := null;
      new.sender_id := null;
      new.via_chat := false;
    else
      words := new.parts #>> '{0,text}';
      if item.status not in ('accepted', 'delivered') or item.sender_id is distinct from new.sender_id
        or new.role <> 'user' or new.is_app
        or new.parts is distinct from jsonb_build_array(jsonb_build_object('type', 'text', 'text', words))
        or (words is distinct from item.text and regexp_replace(words, '^\[text [1-9][0-9]*\] ', '') is distinct from item.text) then
        raise exception 'Invalid teammate attribution.' using errcode = '42501';
      end if;
      new.via_chat := item.via_chat;
      new.source_chat_id := item.source_chat_id;
    end if;
  elsif (new.sender_id is not null and new.sender_id is distinct from me)
    or ((new.sender_id is not null or new.via_chat) and (new.role <> 'user' or new.is_app)) then
    raise exception 'Invalid message sender.' using errcode = '42501';
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
