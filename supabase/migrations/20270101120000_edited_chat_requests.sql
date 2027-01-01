-- An agent changes a message that's waiting for a teammate to accept it, in one step: the one waiting is revoked and the new one
-- takes its place, or neither happens. The app revoked, then sent, so a send that failed left the teammate with neither. The
-- new one is a request of its own, by its own id, so accepting the old one never accepts words that weren't read.
set local lock_timeout = '2s';

-- When it was last changed, and the request it was at first, which it has the place of (created_at). None: never changed.
alter table public.chat_inbox add column edited_at timestamptz, add column original_id uuid,
  add constraint chat_inbox_edited_check check ((edited_at is null) = (original_id is null));

-- The new one is sent by send_chat_message, so who can send, where to, whether the team shares, its free messages and what a write
-- costs are decided where they always are. What that refuses undoes all of this.
create function void_private.replace_chat_message(replaced uuid, chat uuid, body text, retry uuid,
  expected_owner uuid, expected_conversation uuid, expected_device uuid, source_chat uuid, source_conversation uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  old record;
  sent uuid;
begin
  -- As revoke_chat_message finds and locks it: accepting it (respond_chat_message) waits for this, or this for that.
  select i.id, i.status, i.created_at, coalesce(i.original_id, i.id) as first_id into old from public.chat_inbox i
    join public.task_chats c on c.id = i.chat_id and c.task_id = i.task_id
    join public.tasks t on t.id = i.task_id and t.org_id = i.org_id and t.device_id = i.device_id
    join public.projects p on p.id = t.project_id
    join public.org_members m on m.org_id = i.org_id and m.user_id = me
    where i.id = replaced and i.sender_id = me and i.via_chat and i.chat_id = chat and t.deleted_at is null and p.removed_at is null
      and i.conversation_id = coalesce(c.conversation_id, c.id)
    for share of c, t, p, m for update of i;
  if not found then
    raise exception 'This request is no longer available.' using errcode = '42501';
  end if;
  -- Asked again after a lost answer: the one it sent then, if it's this one's.
  select i.original_id into sent from public.chat_inbox i where i.sender_id = me and i.request_id = retry;
  if found then
    if old.status <> 'revoked' or sent is distinct from old.first_id then
      raise exception 'Message request already used.' using errcode = '22023';
    end if;
    return void_private.send_chat_message(chat, body, retry, true, expected_owner, expected_conversation, expected_device, source_chat, source_conversation);
  end if;
  if old.status <> 'pending' then
    raise exception 'Only pending messages can be replaced.' using errcode = '22023';
  end if;
  sent := void_private.send_chat_message(chat, body, retry, true, expected_owner, expected_conversation, expected_device, source_chat, source_conversation);
  update public.chat_inbox set status = 'revoked', text = '' where id = old.id;
  update public.chat_inbox set created_at = old.created_at, edited_at = now(), original_id = old.first_id where id = sent;
  return sent;
end;
$$;

create function public.replace_chat_message(replaced uuid, chat uuid, body text, request_id uuid,
  expected_owner uuid, expected_conversation uuid, expected_device uuid, source_chat uuid default null, source_conversation uuid default null)
returns uuid language sql security invoker set search_path = '' as $$
  select void_private.replace_chat_message(replaced, chat, body, request_id, expected_owner, expected_conversation, expected_device, source_chat, source_conversation);
$$;
revoke all on function public.replace_chat_message(uuid, uuid, text, uuid, uuid, uuid, uuid, uuid, uuid),
  void_private.replace_chat_message(uuid, uuid, text, uuid, uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.replace_chat_message(uuid, uuid, text, uuid, uuid, uuid, uuid, uuid, uuid),
  void_private.replace_chat_message(uuid, uuid, text, uuid, uuid, uuid, uuid, uuid, uuid) to authenticated;
notify pgrst, 'reload schema';
