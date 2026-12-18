-- Keep mode independent of message content, including when a teammate speaks first.
-- Existing chats may have only the legacy first-part marker. No transcript backfill.
set local lock_timeout = '2s';
alter table public.task_chats
  add column mode text,
  add constraint task_chats_mode check (mode in ('chat', 'spec')) not valid;
grant insert (mode), update (mode) on public.task_chats to authenticated;

-- Older clients still upload AI SDK parts. Rebuild public content from primitive
-- display fields, without storing tool calls, results, reasoning or provider data.
create function void_chat_private.project_shared_parts() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  -- Leave SQL NULL for the existing NOT NULL constraint.
  if new.parts is null then return new; end if;
  -- Never silently repair a forged teammate prompt. Only the old seq-0 mode
  -- marker is removable. message_sender checks authorship and approved text next.
  if new.inbox_id is not null or (tg_op = 'UPDATE' and old.inbox_id is not null) then
    if new.seq = 0 and new.parts #>> '{0,voidMode}' in ('chat', 'spec') then
      new.parts := new.parts #- '{0,voidMode}';
    end if;
    if new.role <> 'user' or new.is_app
       or jsonb_typeof(new.parts #> '{0,text}') is distinct from 'string'
       or new.parts is distinct from jsonb_build_array(jsonb_build_object('type', 'text', 'text', new.parts #>> '{0,text}')) then
      raise exception 'Invalid teammate attribution.' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.is_app or new.role not in ('user', 'assistant') then
    -- Match desktop's app role. Empty generated prompts are not human sends.
    if new.is_app and new.role = 'user' then new.role := 'app'; end if;
    new.parts := '[]'::jsonb;
    return new;
  end if;

  -- Older desktops encode visible messages as tool calls. Convert only the
  -- words, option labels and item state. Never retain the raw input or output.
  -- Already-projected text bypasses this translation on every retry.
  if new.role = 'assistant' and new.parts @? '$[*] ? (@.type == "dynamic-tool" || @.type like_regex "^tool-")' then
    with calls as (
      select part, ord, part -> 'input' as args,
        case when part ->> 'state' in ('input-available','output-available') then
          case when part ->> 'type' = 'dynamic-tool' then part ->> 'toolName'
               when part ->> 'type' like 'tool-%' then substr(part ->> 'type', 6) end
        end as tool
      from jsonb_array_elements(new.parts) with ordinality as p(part, ord)
    ), labels as (
      select part, ord, args -> 'id' as id,
        case
          when tool = 'tell_user' then 'note'
          when tool in ('ask_user_text','wait_for_user','ask_user_options','ask_user') then 'question'
          when tool = 'item_status' and args ->> 'status' in ('done','irrelevant') then 'done'
          when tool = 'item_status' and args ->> 'status' in ('working','in_progress') then 'working'
        end as kind,
        case
          when tool = 'tell_user' and jsonb_typeof(args -> 'text') = 'string' then args ->> 'text'
          when tool in ('ask_user_text','wait_for_user') then
            case when jsonb_typeof(args -> 'message') = 'string' and args ->> 'message' ~ '\S' then args ->> 'message'
                 when jsonb_typeof(args -> 'awaiting') = 'string' then args ->> 'awaiting' end
          when tool in ('ask_user_options','ask_user') and jsonb_typeof(args -> 'questions') = 'array' then (
            select string_agg(concat_ws(E'\n', q ->> 'question', (
              select string_agg(opt ->> 'label', E'\n' order by n)
              from jsonb_array_elements(case when jsonb_typeof(q -> 'options') = 'array'
                then q -> 'options' else '[]'::jsonb end) with ordinality as opts(opt, n)
              where jsonb_typeof(opt -> 'label') = 'string'
            )), E'\n\n' order by pos)
            from jsonb_array_elements(args -> 'questions') with ordinality as questions(q, pos)
            where jsonb_typeof(q -> 'question') = 'string'
          )
          when tool = 'item_status' then ''
        end as words
      from calls
    )
    select coalesce(jsonb_agg(case when kind is null then part else
        jsonb_build_object('type','text','text',words,'voidDisplay',kind,'voidItem',id)
      end order by ord), '[]'::jsonb) into new.parts
    from labels
    where (kind is null and (part ->> 'type' = 'text' or part = jsonb_build_object('text', part -> 'text')))
      or (kind in ('note','question') and words ~ '\S')
      or (kind in ('working','done') and case when jsonb_typeof(id) = 'number' then
        (id::text)::numeric between 1 and 9007199254740991 and trunc((id::text)::numeric) = (id::text)::numeric else false end);
  end if;

  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'type', 'text',
    'text', part -> 'text',
    'voidMode', case when part ->> 'voidMode' in ('chat', 'spec') then part ->> 'voidMode' end,
    'voidItem', case when new.role = 'assistant' and item between 1 and 9007199254740991
      and trunc(item) = item then item end,
    'voidDisplay', case when new.role = 'assistant' and part ->> 'voidDisplay' in ('note', 'question', 'working', 'done')
      then part ->> 'voidDisplay' end,
    'voidFinished', case when new.role = 'assistant' and part -> 'voidFinished' = 'true'::jsonb then true end
  )) order by ord), '[]'::jsonb) into new.parts
  from (
    select part, ord, case when jsonb_typeof(part -> 'voidItem') = 'number' then (part ->> 'voidItem')::numeric end as item
    from jsonb_array_elements(new.parts) with ordinality as p(part, ord)
    where jsonb_typeof(part -> 'text') = 'string'
      -- Some early prompts, including status controls, contained just {text}.
      and (part ->> 'type' = 'text' or part = jsonb_build_object('text', part -> 'text'))
  ) visible;

  -- Adding type to legacy text-only objects can increase an otherwise valid payload.
  if octet_length(new.parts::text) > 1048576 then
    raise sqlstate 'PT413' using message = 'This item is too large. Shorten it before sharing.';
  end if;
  return new;
end;
$$;
revoke execute on function void_chat_private.project_shared_parts() from public, anon, authenticated, service_role;
-- PostgreSQL fires same-kind triggers alphabetically. Check raw bytes before
-- projecting, then pass the exact inbox text to message_sender and the plan guards.
create trigger message_public_parts before insert or update on public.messages
  for each row execute function void_chat_private.project_shared_parts();

-- An admitted edit can occupy the same sequence number as the original turn.
-- Delete and publish together so a stale client, an attribution failure or a
-- rejected send cannot leave a hole in the team's history.
create function public.replace_shared_turn(target_chat uuid, replacement jsonb, displaced text[]) returns void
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

  -- Keep the normal RLS, sender attribution and reservation checks on the insert.
  insert into public.messages (id, chat_id, seq, role, parts, done, created_at, sender_id, inbox_id, is_app)
    values (turn.id, target_chat, turn.seq, 'user', turn.parts, true, turn.created_at, turn.sender_id, turn.inbox_id, false);
end;
$$;
revoke all on function public.replace_shared_turn(uuid,jsonb,text[]) from public, anon, authenticated, service_role;
grant execute on function public.replace_shared_turn(uuid,jsonb,text[]) to authenticated;

notify pgrst, 'reload schema';
