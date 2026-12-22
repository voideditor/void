-- As the migration role on a scratch database. Exercise real RLS and sender verification.
begin;
do $$
declare
  host uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  team uuid;
  project uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
  device uuid := gen_random_uuid();
  chat uuid := gen_random_uuid();
  fork uuid := gen_random_uuid();
  item uuid;
  reply text := gen_random_uuid()::text;
  bad jsonb;
  clean jsonb := '[{"type":"text","text":"Hello"}]';
  expected jsonb := '[
    {"type":"text","text":"First"},
    {"type":"text","text":"Second"},
    {"type":"text","text":"Third"},
    {"type":"text","text":"Fourth"}
  ]';
  actual jsonb;
  previous text;
  original text := gen_random_uuid()::text;
  old_reply text := gen_random_uuid()::text;
  later text := gen_random_uuid()::text;
  edit text := gen_random_uuid()::text;
  blocked text := gen_random_uuid()::text;
  admission record;
  replacement jsonb;
  displaced text[];
begin
  if has_function_privilege('authenticated', 'void_chat_private.project_shared_parts()', 'execute')
    or has_function_privilege('anon', 'public.replace_shared_turn(uuid,jsonb,text[])', 'execute')
    or not has_function_privilege('authenticated', 'public.replace_shared_turn(uuid,jsonb,text[])', 'execute')
    or has_function_privilege('authenticated', 'void_chat_private.check_message_sender()', 'execute')
  then raise exception 'Unexpected transcript privileges'; end if;

  insert into auth.users(id) values (host), (peer);
  select id into strict team from public.orgs where created_by = host;
  update public.orgs set sharing = true where id = team;
  insert into public.org_members(org_id, user_id, role) values (team, peer, 'member');
  insert into public.devices(id, user_id, install_id, platform, arch) values (device, host, gen_random_uuid(), 'darwin', 'arm64');
  insert into public.projects(id, org_id, repo, name, created_by) values (project, team, 'github.com/test/transcript', 'Demo', host);
  insert into public.tasks(id, org_id, project_id, creator_id, device_id, status) values (task, team, project, host, device, 'working');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', host::text, true);
  -- Old readers hide ordinary text in Spec mode. Neither an older host's insert,
  -- update nor upsert can restore it; new hosts omit the compatibility column.
  insert into public.task_chats(id, task_id, kind, mode) values (chat, task, 'manager', 'spec');
  if not exists (select from public.task_chats where id = chat and mode = 'chat')
  then raise exception 'Legacy insert hid the shared transcript'; end if;
  update public.task_chats set mode = 'spec' where id = chat;
  if not exists (select from public.task_chats where id = chat and mode = 'chat')
  then raise exception 'Legacy update hid the shared transcript'; end if;
  insert into public.task_chats(id, task_id, kind, mode) values (chat, task, 'manager', 'spec')
    on conflict (id) do update set mode = excluded.mode;
  insert into public.task_chats(id, task_id, kind) values (chat, task, 'manager'), (fork, task, 'agent')
    on conflict (id) do update set kind = excluded.kind;
  if (select count(*) from public.task_chats where id in (chat, fork) and mode = 'chat') <> 2
  then raise exception 'Mode-less insert or upsert left a legacy reader guessing the mode'; end if;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  update public.task_chats set title = 'Changed' where id = chat;
  if found then raise exception 'Teammate changed the chat'; end if;
  item := public.send_chat_message(chat, 'Hello', gen_random_uuid());
  perform set_config('request.jwt.claim.sub', host::text, true);
  perform public.respond_chat_message(item, device, 'accept');

  -- Never turn a modified or multi-part teammate prompt into an authorized one.
  for bad in select parts from (values
    ('[{"type":"text","text":"Changed"}]'::jsonb),
    ('[{"type":"text","text":"[text 1] Hello"}]'),
    ('[{"type":"text","text":"Hello","voidMode":"chat"}]'),
    ('[{"type":"text","text":"Hello"},{"type":"reasoning","text":"hidden"}]'),
    ('[{"type":"text","text":"Hello"},{"type":"text","text":"extra"}]'),
    ('[{"type":"text","text":{"nested":"Hello"}}]')
  ) invalid(parts) loop
    begin
      insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
        values (item::text, chat, 0, 'user', bad, peer, item);
      raise exception 'Invalid teammate payload accepted: %', bad;
    exception when insufficient_privilege then null; end;
  end loop;
  begin
    insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
      values (item::text, chat, 0, 'user', clean, host, item);
    raise exception 'Wrong sender accepted';
  exception when insufficient_privilege then null; end;
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
    values (item::text, chat, 0, 'user', clean, peer, item);
  perform public.respond_chat_message(item, device, 'deliver');
  update public.messages set parts = clean where id = item::text;
  if not exists (select from public.messages where id = item::text and parts = clean and sender_id = peer and inbox_id = item)
  then raise exception 'First-message attribution or canonical text lost'; end if;
  begin
    update public.messages set inbox_id = null, parts = clean || '[{"type":"tool-read"}]'::jsonb where id = item::text;
    raise exception 'Extra part accepted on retry';
  exception when insufficient_privilege then null; end;

  begin
    insert into public.messages(id, chat_id, seq, role, parts) values (reply, chat, 1, 'assistant', null);
    raise exception 'NULL parts silently accepted';
  exception when not_null_violation then null; end;
  begin
    insert into public.messages(id, chat_id, seq, role, parts) values (reply, chat, 1, 'assistant', '{}');
    raise exception 'Invalid parts container accepted';
  exception when sqlstate 'PT413' then null; end;
  insert into public.messages(id, chat_id, seq, role, parts, done)
    values (reply, chat, 1, 'assistant', '[
      {"type":"reasoning","text":"private"},
      {"type":"text","text":"private","localOnly":true},
      {"type":"tool-ask_user_text","state":"output-available","input":{"message":"private"},"localOnly":true},
      {"type":"tool-read","input":{"path":"private"},"output":"private"},
      {"type":"text","text":"First","providerMetadata":{"secret":true},"voidItem":12,"voidDisplay":"question","voidFinished":true},
      {"type":"file","url":"private"},
      {"type":"text","text":"Second","voidItem":"12","voidDisplay":"hidden","voidFinished":"true","voidMode":{}},
      {"type":"text","text":"Third","voidItem":1.25,"voidDisplay":{"text":"secret"},"voidFinished":false},
      {"type":"text","text":"Fourth","voidItem":9007199254740992,"voidDisplay":"note"},
      {"type":"text","text":{"content":"private"}},
      {"type":"dynamic-tool","text":"private"},
      {"type":"tool-result","output":"private"}
    ]', false) returning parts into actual;
  if actual is distinct from expected then raise exception 'Unexpected visible reply: %', actual; end if;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  if not exists (select from public.task_chats c join public.messages m on m.chat_id = c.id
    where c.id = chat and c.mode = 'chat' and m.id = reply and m.parts = expected)
  then raise exception 'Legacy reader lost the plain-text reply after mixed-version upserts'; end if;
  perform set_config('request.jwt.claim.sub', host::text, true);
  update public.messages set parts = expected || '[{"type":"reasoning","text":"private"}]'::jsonb, done = true where id = reply;
  if not exists (select from public.messages where id = reply and parts = expected and done)
  then raise exception 'Final reply lost state, ordering or privacy'; end if;

  -- Older SDK calls keep only the question and option labels, not arbitrary
  -- input, output, metadata or obsolete tools.
  update public.messages set parts = '[
    {"type":"tool-tell_user","state":"output-available","input":{"text":"private"}},
    {"type":"tool-ask_user_text","state":"output-available","input":{"id":2,"message":"Which version?","awaiting":"private"}},
    {"type":"tool-wait_for_user","state":"output-available","input":{"awaiting":"Pick a date"}},
    {"type":"dynamic-tool","toolName":"ask_user_text","state":"input-available","input":{"message":"   ","awaiting":"Select a region"}},
    {"type":"tool-ask_user_options","state":"input-available","input":{"id":3,"questions":[
      {"question":"Color?","options":[{"label":"Green","value":"private"},{"label":"Red","description":"private"}]},
      {"question":"Size?","options":[{"label":"Small"},{"label":"Large"}]}
    ]}},
    {"type":"dynamic-tool","toolName":"ask_user","state":"output-available","input":{"questions":[{"question":"Continue?","options":[{"label":"Yes"}]}]},"output":{"answers":"private"}},
    {"type":"tool-ask_user_text","state":"input-streaming","input":{"message":"private"}},
    {"type":"tool-ask_user_text","state":"output-error","input":{"message":"private"}},
    {"type":"tool-ask_user_text","state":"output-available","input":{"message":"private"},"output":{"shown":false}},
    {"type":"tool-wait_for_user","state":"output-available","input":{"message":"private"},"output":{"skipped":true}},
    {"type":"tool-ask_user_options","state":"output-available","input":{"questions":[{"question":"private"}]},"output":{"skipped":true}},
    {"type":"tool-ask_user_options","state":"output-available","input":{"questions":"private"}},
    {"type":"tool-show_widget","state":"output-available","input":{"html":"private"}},
    {"type":"dynamic-tool","toolName":"read_chat","state":"output-available","input":{"text":"private"},"output":"private"}
  ]' where id = reply returning parts into actual;
  if actual is distinct from '[
    {"type":"text","text":"Which version?"},
    {"type":"text","text":"Pick a date"},
    {"type":"text","text":"Select a region"},
    {"type":"text","text":"Color?\nGreen\nRed\n\nSize?\nSmall\nLarge"},
    {"type":"text","text":"Continue?\nYes"}
  ]'::jsonb then raise exception 'Legacy display content or privacy changed: %', actual; end if;
  update public.messages set parts = actual where id = reply returning parts into expected;
  if expected is distinct from actual then raise exception 'Projected legacy reply changed on retry'; end if;

  insert into public.messages(id, chat_id, seq, role, parts, is_app) values
    (gen_random_uuid()::text, chat, 2, 'user', '[{"type":"text","text":"generated"}]', true),
    (gen_random_uuid()::text, chat, 3, 'app', '[{"type":"text","text":"summary"}]', false),
    (gen_random_uuid()::text, chat, 4, 'assistant', '[{"type":"tool-read","output":"private"}]', false);
  if exists (select from public.messages where chat_id = chat and seq >= 2 and parts <> '[]'::jsonb)
  then raise exception 'Generated content retained'; end if;
  -- Local chat-to-chat prompts have no inbox. Only the host can be the sender.
  begin
    insert into public.messages(id, chat_id, seq, role, sender_id, via_chat)
      values (gen_random_uuid()::text, fork, 0, 'user', peer, true);
    raise exception 'Local chat impersonated a teammate';
  exception when insufficient_privilege then null; end;
  begin
    update public.messages set via_chat = true where id = reply;
    raise exception 'Assistant marked as an incoming agent message';
  exception when insufficient_privilege then null; end;
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, via_chat)
    values (gen_random_uuid()::text, fork, 0, 'user',
      '[{"type":"text","text":"Prompt","voidMode":"chat","voidItem":1,"voidDisplay":"done","voidFinished":true,"sourceTitle":"private"}]', host, true)
    returning parts into actual;
  if actual is distinct from '[{"type":"text","text":"Prompt"}]'::jsonb
    or not exists (select from public.messages where chat_id = fork and via_chat and sender_id = host and inbox_id is null)
  then raise exception 'Unexpected visible user prompt: %', actual; end if;
  reset role;
  if (select count(*) from void_plan_private.team_sends where org_id = team) <> 2
    or not exists (select from void_plan_private.team_sends where org_id = team and sender_id = peer and message_id = item::text and published)
  then raise exception 'Incorrect billing for first teammate prompt or generated content'; end if;

  -- The replacement is the tenth send. Its original turn and an obsolete
  -- reply must survive every rejected attempt, then disappear together.
  update void_plan_private.team_trials set started_at = now() - interval '169 hours' where org_id = team;
  set local role authenticated;
  select id into strict previous from public.messages where chat_id = fork and seq = 0;
  insert into public.messages(id, chat_id, seq, role, parts, done) values
    (original, fork, 1, 'user', '[{"type":"text","text":"Original"}]', true),
    (old_reply, fork, 2, 'assistant', '[{"type":"text","text":"Obsolete"}]', true),
    (later, fork, 3, 'assistant', '[{"type":"text","text":"Keep"}]', true);
  select * into strict admission from public.reserve_team_messages(team,
    array(select gen_random_uuid()::text from generate_series(1, 6)) || array[edit, blocked]);
  if admission.accepted <> 7 or admission.seats <> 2 then raise exception 'Expected to reach the free limit'; end if;
  replacement := jsonb_build_object(
    'chat_id', fork, 'id', edit, 'seq', 1, 'role', 'user', 'done', true, 'created_at', now(),
    'parts', '[{"type":"text","text":"Edited"}]'::jsonb, 'sender_id', host, 'inbox_id', null, 'is_app', false, 'via_chat', true);
  -- Even if supplied, the earlier message and another chat's reply are out of scope.
  displaced := array[original, old_reply, previous, reply];
  perform set_config('request.jwt.claim.sub', peer::text, true);
  begin
    perform public.replace_shared_turn(fork, replacement, displaced);
    raise exception 'Peer replaced the host’s message';
  exception when sqlstate 'PT409' then null; end;
  perform set_config('request.jwt.claim.sub', host::text, true);
  begin
    perform public.replace_shared_turn(fork, replacement || '{"role":"assistant"}'::jsonb, displaced);
    raise exception 'Non-user replacement accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.replace_shared_turn(fork, replacement, array[old_reply]);
    raise exception 'Changed edit position accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.replace_shared_turn(fork, replacement || jsonb_build_object('sender_id', peer, 'inbox_id', item), displaced);
    raise exception 'Forged inbox edit accepted';
  exception when insufficient_privilege then null; end;
  begin
    -- A legacy client omitting the marker still reaches the reservation check.
    perform public.replace_shared_turn(fork, (replacement - 'via_chat') || jsonb_build_object('id', blocked), displaced);
    raise exception 'Unreserved edit accepted while paused';
  exception when sqlstate 'PT402' then null; end;
  if (select array_agg(id order by seq) from public.messages where chat_id = fork)
      is distinct from array[previous, original, old_reply, later] then
    raise exception 'Rejected edit damaged the original transcript';
  end if;

  perform public.replace_shared_turn(fork, replacement, displaced);
  begin
    perform public.replace_shared_turn(fork, replacement, array[later]);
    raise exception 'Repeated edit succeeded against a stale snapshot';
  exception when sqlstate 'PT409' then null; end;
  if (select array_agg(id order by seq) from public.messages where chat_id = fork)
      is distinct from array[previous, edit, later]
    or not exists (select from public.messages where id = reply and chat_id = chat and seq = 1)
    or not exists (select from public.messages where id = edit and chat_id = fork and seq = 1
      and role = 'user' and done and sender_id = host and via_chat and parts = replacement -> 'parts')
  then raise exception 'Admitted edit replaced unrelated history or lost its payload'; end if;
  reset role;
  if (select count(*) from void_plan_private.team_sends where org_id = team) <> 10
    or not exists (select from void_plan_private.team_sends where org_id = team and message_id = edit and published)
  then raise exception 'Admitted edit consumed the wrong reservation'; end if;
end;
$$;
select 'Shared transcript passed' as result;
rollback;
