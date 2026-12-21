-- Share only that another chat sent the message, never that chat's ID or title.
set local lock_timeout = '2s';
alter table public.chat_inbox add column via_chat boolean not null default false;
alter table public.messages add column via_chat boolean not null default false;
grant insert (via_chat), update (via_chat) on public.messages to authenticated;

-- Both RPCs use the same locked route, sender, retry namespace and reservation.
-- Only an agent send names the destination it saw before approval, including on retry.
create function void_chat_private.send_chat_message(chat uuid, body text, retry uuid, via_agent boolean,
  expected_owner uuid, expected_conversation uuid, expected_device uuid)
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
  perform void_plan_private.lock_sends(target.org_id);
  insert into public.chat_inbox(request_id, org_id, task_id, chat_id, conversation_id, owner_id, device_id, sender_id, text, auto_send, via_chat)
    values (retry, target.org_id, target.id, chat, target.conversation, target.creator_id, target.device_id, me, body, target.auto_send, via_agent)
    on conflict (sender_id, request_id) do nothing returning id into sent;
  if sent is null then
    select i.id into sent from public.chat_inbox i
      where i.sender_id = me and i.request_id = retry and i.chat_id = chat and i.text = body and i.via_chat = via_agent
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

-- Keep the existing three-argument public RPC and its teammate-only behavior.
create or replace function void_chat_private.send_chat_message(chat uuid, body text, retry uuid)
returns uuid language sql security invoker set search_path = '' as $$
  select void_chat_private.send_chat_message(chat, body, retry, false, null, null, null);
$$;
create function public.send_chat_message(chat uuid, body text, request_id uuid,
  expected_owner uuid, expected_conversation uuid, expected_device uuid)
returns uuid language sql security invoker set search_path = '' as $$
  select void_chat_private.send_chat_message(chat, body, request_id, true, expected_owner, expected_conversation, expected_device);
$$;
revoke execute on function public.send_chat_message(uuid,text,uuid,uuid,uuid,uuid),
  void_chat_private.send_chat_message(uuid,text,uuid,boolean,uuid,uuid,uuid) from public, anon, service_role;
grant execute on function public.send_chat_message(uuid,text,uuid,uuid,uuid,uuid),
  void_chat_private.send_chat_message(uuid,text,uuid,boolean,uuid,uuid,uuid) to authenticated;

-- Even another device of your own must claim the request before delivery. Only
-- other people's requests need Accept enabled both at send time and at claim.
create or replace function void_chat_private.respond_chat_message(ticket uuid, device uuid, decision text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  current_status text;
  automatic boolean;
  next_status text;
begin
  select i.status, i.auto_send and (pref.teammate_messages = 'immediate' or (i.via_chat and i.sender_id = me))
    into current_status, automatic
    from public.chat_inbox i join public.task_chats c on c.id = i.chat_id
    join public.tasks t on t.id = c.task_id
    join public.projects p on p.id = t.project_id
    join public.devices d on d.id = t.device_id and d.user_id = me
    join public.profiles pref on pref.id = me
    join public.org_members host on host.org_id = t.org_id and host.user_id = me
    join public.org_members sender on sender.org_id = t.org_id and sender.user_id = i.sender_id
    where i.id = ticket and i.owner_id = me and i.device_id = device and t.device_id = device and t.creator_id = me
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

-- The host can mark its own local user turns. For an inbox turn, the server
-- supplies the marker, including on forks and uploads by older hosts.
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
    return new;
  end if;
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
    end if;
  elsif (new.sender_id is not null and new.sender_id is distinct from me)
    or ((new.sender_id is not null or new.via_chat) and (new.role <> 'user' or new.is_app)) then
    raise exception 'Invalid message sender.' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- At the sync limit an admitted turn may replace a stale row at the same position.
-- Carry the same local marker as a direct upload; older clients omit it.
create or replace function public.replace_shared_turn(target_chat uuid, replacement jsonb, displaced text[]) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  turn public.messages;
  matched boolean;
begin
  if target_chat is null or jsonb_typeof(replacement) is distinct from 'object'
    or not (replacement @> '{"role":"user","done":true,"is_app":false}'::jsonb)
    or jsonb_typeof(replacement -> 'id') is distinct from 'string'
    or jsonb_typeof(replacement -> 'seq') is distinct from 'number'
    or jsonb_typeof(replacement -> 'parts') is distinct from 'array'
    or coalesce(cardinality(displaced), 0) = 0 or array_ndims(displaced) <> 1 then
    raise exception 'Invalid replacement turn.' using errcode = '22023';
  end if;
  turn := jsonb_populate_record(null::public.messages, replacement);
  if turn.chat_id is distinct from target_chat or btrim(turn.id) = '' or turn.seq < 0
    or turn.created_at is null or turn.parts = '[]'::jsonb
    or exists (select from jsonb_array_elements(turn.parts) p(part)
      where jsonb_typeof(part -> 'text') is distinct from 'string'
        or part <> jsonb_build_object('type', 'text', 'text', part -> 'text')) then
    raise exception 'Expected a complete user message for the target chat.' using errcode = '22023';
  end if;
  if turn.id = any(displaced) or exists (select from public.messages where id = turn.id) then
    raise sqlstate 'PT409' using message = 'This message is already shared. Refresh the conversation.';
  end if;
  with removed as (
    delete from public.messages
    where chat_id = target_chat and seq >= turn.seq and id = any(displaced)
    returning seq
  )
  select bool_or(seq = turn.seq) into matched from removed;
  if matched is not true then
    raise sqlstate 'PT409' using message = 'The original message has changed. Refresh the conversation.';
  end if;
  insert into public.messages (id, chat_id, seq, role, parts, done, created_at, sender_id, inbox_id, is_app, via_chat)
    values (turn.id, target_chat, turn.seq, 'user', turn.parts, true, turn.created_at, turn.sender_id, turn.inbox_id, false, coalesce(turn.via_chat, false));
end;
$$;

notify pgrst, 'reload schema';
