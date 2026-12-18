-- A revoked request keeps only its idempotency and routing information. Updating instead of deleting
-- lets both participants' existing filtered Realtime subscriptions observe the withdrawal.
set local lock_timeout = '5s';
alter table public.chat_inbox
  drop constraint chat_inbox_status_check,
  drop constraint chat_inbox_text_check,
  add constraint chat_inbox_status_check check (status in ('pending', 'accepted', 'declined', 'delivered', 'revoked')),
  add constraint chat_inbox_text_check check (
    case when status = 'revoked' then text = ''
         else char_length(text) between 1 and 16000 and text ~ '[^[:space:]]' end
  ),
  add column share_decline boolean not null default false;

-- Earlier requests were private until delivery. Only new, explicitly declined messages can be read
-- by the rest of the team, while they have access to this shared conversation.
alter table public.chat_inbox alter column share_decline set default true;
alter policy "Requests: just the two people, while shared" on public.chat_inbox
  rename to "Requests: participants and shared declines";
alter policy "Requests: participants and shared declines" on public.chat_inbox using (
  exists (
    select 1 from public.tasks t join public.projects p on p.id = t.project_id
    where t.id = chat_inbox.task_id and t.org_id = chat_inbox.org_id and t.device_id = chat_inbox.device_id
      and t.deleted_at is null and p.removed_at is null
  ) and (
    (select auth.uid()) in (sender_id, owner_id) or (
      status = 'declined' and share_decline and exists (
        select 1 from public.task_chats c where c.id = chat_inbox.chat_id and c.task_id = chat_inbox.task_id
          and coalesce(c.conversation_id, c.id) = chat_inbox.conversation_id
      )
    )
  )
);

-- Closing requests when a chat resets or moves is not a decision by the owner.
create or replace function void_chat_private.close_requests() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'task_chats' then
    update public.chat_inbox set status = 'declined', share_decline = false where chat_id = old.id and status in ('pending', 'accepted');
  else
    update public.chat_inbox set status = 'declined', share_decline = false where task_id = old.id and status in ('pending', 'accepted');
  end if;
  return new;
end;
$$;

-- Serialize with respond_chat_message. Repeating a successful revoke after a lost response is harmless.
create function void_chat_private.revoke_chat_message(ticket uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  current_status text;
begin
  select i.status into current_status from public.chat_inbox i
    join public.task_chats c on c.id = i.chat_id and c.task_id = i.task_id
    join public.tasks t on t.id = i.task_id and t.org_id = i.org_id and t.device_id = i.device_id
    join public.projects p on p.id = t.project_id
    join public.org_members m on m.org_id = i.org_id and m.user_id = me
    where i.id = ticket and i.sender_id = me and t.deleted_at is null and p.removed_at is null
      and i.conversation_id = coalesce(c.conversation_id, c.id)
    for share of c, t, p, m for update of i;
  if not found then
    raise exception 'This request is no longer available.' using errcode = '42501';
  end if;
  if current_status = 'revoked' then return; end if;
  if current_status <> 'pending' then
    raise exception 'Only pending messages can be revoked.' using errcode = '22023';
  end if;
  update public.chat_inbox set status = 'revoked', text = '' where id = ticket;
end;
$$;

create function public.revoke_chat_message(request_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select void_chat_private.revoke_chat_message(request_id);
$$;
revoke execute on function public.revoke_chat_message(uuid), void_chat_private.revoke_chat_message(uuid)
  from public, anon, service_role;
grant execute on function public.revoke_chat_message(uuid), void_chat_private.revoke_chat_message(uuid) to authenticated;
notify pgrst, 'reload schema';
