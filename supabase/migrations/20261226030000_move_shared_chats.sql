-- A shared chat can go to another of its creator's sessions in the same team, as it does in the app: moved there, its session
-- moved there with it, or an agent put in its session's place. This was refused, so the session it went to never synced
-- again. It keeps its messages, and what teammates sent it goes with it.
set local lock_timeout = '2s';

create function void_private.move_chat() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  same_device boolean;
begin
  -- Row security has checked that both sessions are the caller's. A session never changes its team or its creator.
  select f.device_id is not distinct from t.device_id into same_device
    from public.tasks f join public.tasks t on t.org_id = f.org_id and t.creator_id = f.creator_id
    where f.id = old.task_id and t.id = new.task_id;
  if not found then
    raise exception 'A chat can only move to another of its creator’s sessions in the same team.' using errcode = '42501';
  end if;
  -- A request is for the computer it was sent to. On another one's session it's closed, as when a session changes computers.
  if not same_device then
    update public.chat_inbox set status = 'declined', share_decline = false where chat_id = new.id and status in ('pending', 'accepted');
  end if;
  -- Who can read a request, and whose name a message has, go by its session.
  update public.chat_inbox set task_id = new.task_id where chat_id = new.id;
  return null;
end;
$$;
revoke all on function void_private.move_chat() from public, anon, authenticated, service_role;

create or replace trigger task_chats_keep_columns before update on public.task_chats
  for each row execute function public.keep_columns('id');
create trigger chat_moved after update of task_id on public.task_chats for each row
  when (old.task_id <> new.task_id) execute function void_private.move_chat();
