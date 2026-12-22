-- One shared transcript format. Keep its ids, order, senders and visible words.
set local lock_timeout = '5s';
lock table public.task_chats, public.messages, public.chat_inbox in share row exclusive mode;

-- A signed-in host can publish only the exact text a teammate sent. A position
-- change must still work after the sender leaves and their inbox entry goes away.
create or replace function void_chat_private.check_message_sender() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  item public.chat_inbox;
begin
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
      -- A task shared again without the original request can't prove authorship.
      new.inbox_id := null;
      new.sender_id := null;
      new.via_chat := false;
    else
      if item.status not in ('accepted', 'delivered') or item.sender_id is distinct from new.sender_id
        or new.role <> 'user' or new.is_app
        or new.parts is distinct from jsonb_build_array(jsonb_build_object('type', 'text', 'text', item.text)) then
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

-- Older hosts may still send SDK parts. Keep only text, including the visible
-- questions and option labels, never calls, answers, reasoning or metadata.
create or replace function void_chat_private.project_shared_parts() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.parts is null then return new; end if;
  if new.inbox_id is not null or (tg_op = 'UPDATE' and old.inbox_id is not null) then
    -- Never project a malformed prompt into an authorized one. message_sender
    -- checks the unmodified part against the original request or previous row.
    if new.role <> 'user' or new.is_app
       or jsonb_typeof(new.parts #> '{0,text}') is distinct from 'string'
       or new.parts is distinct from jsonb_build_array(jsonb_build_object('type', 'text', 'text', new.parts #>> '{0,text}')) then
      raise exception 'Invalid teammate attribution.' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.is_app or new.role not in ('user', 'assistant') then
    if new.is_app and new.role = 'user' then new.role := 'app'; end if;
    new.parts := '[]'::jsonb;
    return new;
  end if;

  with calls as (
    select part, ord, part -> 'input' as args,
      case when new.role = 'assistant' and part ->> 'state' in ('input-available','output-available')
        and part #> '{output,skipped}' is distinct from 'true'::jsonb then
        case when part ->> 'type' = 'dynamic-tool' then part ->> 'toolName'
             when part ->> 'type' like 'tool-%' then substr(part ->> 'type', 6) end
      end as tool
    from jsonb_array_elements(new.parts) with ordinality as p(part, ord)
    where part -> 'localOnly' is distinct from 'true'::jsonb
  ), visible as (
    select ord, case
      when jsonb_typeof(part -> 'text') = 'string'
        and (part ->> 'type' = 'text' or part = jsonb_build_object('text', part -> 'text')) then part ->> 'text'
      when tool in ('ask_user_text','wait_for_user') and part #> '{output,shown}' is distinct from 'false'::jsonb then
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
    end as words from calls
  )
  select coalesce(jsonb_agg(jsonb_build_object('type','text','text',words) order by ord), '[]'::jsonb) into new.parts
  from visible where words is not null and (new.role = 'user' or words ~ '\S');

  -- Adding type to legacy text-only objects can increase an otherwise valid payload.
  if octet_length(new.parts::text) > 1048576 then
    raise sqlstate 'PT413' using message = 'This item is too large. Shorten it before sharing.';
  end if;
  return new;
end;
$$;

-- Bracketed user text is no longer a control or exempt from send limits.
create or replace function void_plan_private.human_message(task_status text, message_role text, parts jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select task_status <> 'unassigned' and message_role = 'user'
    and coalesce(parts -> -1 ->> 'text', '') !~ '^\[(agent report|terminal)\] ';
$$;

-- Backfill under the write lock. Only the migration can change previously
-- verified text, and it never changes the sender or inbox binding. Keep the
-- projection trigger on: even rows predating it get the normal redactions.
do $$
begin
  alter table public.messages disable trigger message_sender;

  -- When the inbox still exists it disambiguates an old host-assigned prefix
  -- from a literal one, including on copies within a task.
  update public.messages m set parts = jsonb_build_array(jsonb_build_object('type','text','text',i.text))
  from public.chat_inbox i
  where m.inbox_id = i.id and m.sender_id = i.sender_id and i.status in ('accepted','delivered')
    and m.parts #>> '{0,text}' <> i.text
    and regexp_replace(m.parts #>> '{0,text}', '^\[text [1-9][0-9]*\] ', '') = i.text;

  -- Older hosts tagged the first part, or only sent the item tools. A numbered
  -- prompt alone isn't evidence: ordinary chats can contain those words too.
  with chats as materialized (
    select c.id, coalesce(c.mode = 'spec', head.parts #>> '{0,voidMode}' = 'spec', exists (
      select from public.messages m where m.chat_id = c.id and m.role = 'assistant'
        and m.parts @? '$[*] ? (
          @.type like_regex "^tool-(tell_user|item_status|list_items)$" ||
          (@.type == "dynamic-tool" && @.toolName like_regex "^(tell_user|item_status|list_items)$") ||
          (@.input.id.type() == "number" && (@.type like_regex "^tool-(ask_user(_text|_options)?|wait_for_user)$" ||
            (@.type == "dynamic-tool" && @.toolName like_regex "^(ask_user(_text|_options)?|wait_for_user)$"))) ||
          @.voidDisplay == "note" || @.voidDisplay == "working" || @.voidDisplay == "done" ||
          (@.voidDisplay == "question" && @.voidItem.type() == "number") || @.voidFinished == true
        )'
    )) as numbered
    from public.task_chats c left join public.messages head on head.chat_id = c.id and head.seq = 0
  )
  update public.messages m set parts = (
    select coalesce(jsonb_agg(case
      when m.inbox_id is not null or (m.via_chat and c.numbered and part ->> 'type' = 'text') then
        jsonb_build_object('type','text','text',regexp_replace(part ->> 'text', '^\[text [1-9][0-9]*\] ', ''))
      when part ->> 'type' = 'file' then jsonb_build_object('type','text','text',
        '(' || case when jsonb_typeof(part -> 'filename') = 'string' then part ->> 'filename' else 'a file' end || ')')
      when m.role = 'user' and c.numbered and jsonb_typeof(part -> 'text') = 'string'
        and (part ->> 'type' = 'text' or part = jsonb_build_object('text', part -> 'text')) then
        jsonb_build_object('type','text','text', case
          when part ->> 'text' = '[keep going]' then 'Continue from where you stopped.'
          when part ->> 'text' ~ '^\[(revoke|unrevoke|done|undone) [0-9]+\]$' then
            case split_part(part ->> 'text', ' ', 1) when '[revoke' then 'Withdrawn' when '[unrevoke' then 'Restored'
              when '[done' then 'Completed' else 'Reopened' end || ' request ' || substring(part ->> 'text' from '[0-9]+')
          else regexp_replace(part ->> 'text', '^\[((text |add to |response )?[0-9]+|question|response( "[^"]*")?)\]( |$)', '')
        end)
      when m.role = 'assistant' and part ->> 'state' in ('input-available','output-available')
        and (part ->> 'type' = 'tool-tell_user' or (part ->> 'type' = 'dynamic-tool' and part ->> 'toolName' = 'tell_user'))
        then jsonb_build_object('type','text','text',part #> '{input,text}')
      -- In a numbered conversation the model's plain text was private. Only
      -- notes and questions were visible. Raw question calls are projected above.
      when m.role = 'assistant' and c.numbered and coalesce(part ->> 'type', 'text') = 'text'
        and coalesce(part ->> 'voidDisplay', '') not in ('note','question') then '{}'::jsonb
      else part end order by ord), '[]'::jsonb)
    from jsonb_array_elements(m.parts) with ordinality as p(part, ord)
    -- Discard large private results *before* the raw upload size check.
    where part -> 'localOnly' is distinct from 'true'::jsonb and (
      coalesce(part ->> 'type', 'text') in ('text','file') or
      (m.role = 'assistant' and case when part ->> 'type' = 'dynamic-tool' then part ->> 'toolName'
        when part ->> 'type' like 'tool-%' then substr(part ->> 'type', 6) end
        in ('tell_user','ask_user_text','wait_for_user','ask_user_options','ask_user'))
    )
  )
  from chats c
  where m.chat_id = c.id and jsonb_typeof(m.parts) = 'array' and (
    (m.inbox_id is null and (c.numbered or m.parts @? '$[*] ? (
      exists(@.voidMode) || exists(@.voidItem) || exists(@.voidDisplay) || exists(@.voidFinished) ||
      @.localOnly == true || @.type == "file" || @.type == "dynamic-tool" || @.type like_regex "^tool-"
    )'))
    -- A departed teammate's request is gone. Only a known numbered chat
    -- assigned a wrapper; strip exactly one, leaving the literal message intact.
    or (m.inbox_id is not null and c.numbered and m.parts #>> '{0,text}' ~ '^\[text [1-9][0-9]*\] '
      and not exists (select from public.chat_inbox i where i.id = m.inbox_id))
  );
  alter table public.messages enable trigger message_sender;
end;
$$;

-- 0.2.51 still selects and upserts mode on every shared chat. Its Spec reader
-- hides plain text, which is now the entire transcript. Keep the column until
-- those clients have upgraded, but never let a retry switch that reader back.
update public.task_chats set mode = 'chat' where mode is distinct from 'chat';
create function void_chat_private.chat_mode_for_legacy_readers() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.mode := 'chat';
  return new;
end;
$$;
revoke all on function void_chat_private.chat_mode_for_legacy_readers() from public, anon, authenticated, service_role;
create trigger chat_mode_for_legacy_readers before insert or update of mode on public.task_chats
  for each row when (new.mode is null or new.mode = 'spec')
  execute function void_chat_private.chat_mode_for_legacy_readers();
notify pgrst, 'reload schema';
