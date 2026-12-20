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
  legacy jsonb := '[{"type":"text","text":"[text 1] Hello","voidMode":"spec"}]';
  clean jsonb := '[{"type":"text","text":"[text 1] Hello"}]';
  expected jsonb := '[
    {"type":"text","text":"First","voidItem":12,"voidDisplay":"question","voidFinished":true},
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
    or has_column_privilege('anon', 'public.task_chats', 'mode', 'insert')
    or has_column_privilege('anon', 'public.task_chats', 'mode', 'update')
  then raise exception 'Unexpected transcript privileges'; end if;

  insert into auth.users(id) values (host), (peer);
  select id into strict team from public.orgs where created_by = host;
  insert into public.org_members(org_id, user_id, role) values (team, peer, 'member');
  insert into public.devices(id, user_id, install_id, platform, arch) values (device, host, gen_random_uuid(), 'darwin', 'arm64');
  insert into public.projects(id, org_id, repo, name, created_by) values (project, team, 'github.com/test/transcript', 'Demo', host);
  insert into public.tasks(id, org_id, project_id, creator_id, device_id, status) values (task, team, project, host, device, 'working');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', host::text, true);
  insert into public.task_chats(id, task_id, kind, mode) values (chat, task, 'manager', 'spec'), (fork, task, 'agent', null);
  update public.task_chats set mode = 'chat' where id = fork;
  begin
    update public.task_chats set mode = 'other' where id = chat;
    raise exception 'Unsupported chat mode accepted';
  exception when check_violation then null; end;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  update public.task_chats set mode = 'chat' where id = chat;
  if found then raise exception 'Teammate changed the mode'; end if;
  if not exists (select from public.task_chats where id = chat and mode = 'spec')
    or not exists (select from public.task_chats where id = fork and mode = 'chat')
  then raise exception 'Mode unavailable before first message'; end if;
  item := public.send_chat_message(chat, 'Hello', gen_random_uuid());
  perform set_config('request.jwt.claim.sub', host::text, true);
  perform public.respond_chat_message(item, device, 'accept');

  -- Never turn a modified or multi-part teammate prompt into an authorized one.
  for bad in select parts from (values
    ('[{"type":"text","text":"Changed","voidMode":"spec"}]'::jsonb),
    ('[{"type":"text","text":"Hello","voidMode":"other"}]'),
    ('[{"type":"text","text":"Hello","voidMode":"spec","voidItem":1}]'),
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
      values (item::text, chat, 1, 'user', legacy, peer, item);
    raise exception 'Mode marker accepted outside first position';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
      values (item::text, chat, 0, 'user', legacy, host, item);
    raise exception 'Wrong sender accepted';
  exception when insufficient_privilege then null; end;
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
    values (item::text, chat, 0, 'user', legacy, peer, item);
  perform public.respond_chat_message(item, device, 'deliver');
  update public.messages set parts = clean where id = item::text;
  update public.messages set parts = legacy where id = item::text;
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
      {"type":"tool-read","input":{"path":"private"},"output":"private"},
      {"type":"text","text":"First","providerMetadata":{"secret":true},"voidItem":12,"voidDisplay":"question","voidFinished":true},
      {"type":"file","url":"private"},
      {"type":"text","text":"Second","voidItem":"12","voidDisplay":"hidden","voidFinished":"true","voidMode":{}},
      {"type":"text","text":"Third","voidItem":1.25,"voidDisplay":{"text":"secret"},"voidFinished":false},
      {"type":"text","text":"Fourth","voidItem":9007199254740992},
      {"type":"text","text":{"content":"private"}},
      {"type":"dynamic-tool","text":"private"},
      {"type":"tool-result","output":"private"}
    ]', false) returning parts into actual;
  if actual is distinct from expected then raise exception 'Unexpected visible reply: %', actual; end if;
  update public.messages set parts = expected || '[{"type":"reasoning","text":"private"}]'::jsonb, done = true where id = reply;
  if not exists (select from public.messages where id = reply and parts = expected and done)
  then raise exception 'Final reply lost state, ordering or privacy'; end if;

  -- An older host replays SDK calls on restart. Preserve the visible words and
  -- item state without accepting arbitrary input, output, or metadata fields.
  update public.messages set parts = '[
    {"type":"tool-tell_user","toolCallId":"private","state":"output-available","input":{"id":1,"text":"Ready","extra":"private"},"output":{"secret":"private"},"providerMetadata":{"token":"private"}},
    {"type":"tool-item_status","state":"output-available","input":{"id":1,"status":"done"}},
    {"type":"dynamic-tool","toolName":"item_status","state":"input-available","input":{"id":2,"status":"in_progress"}},
    {"type":"tool-ask_user_text","state":"output-available","input":{"id":2,"message":"Which version?","awaiting":"private"}},
    {"type":"tool-wait_for_user","state":"output-available","input":{"awaiting":"Pick a date"}},
    {"type":"dynamic-tool","toolName":"ask_user_text","state":"input-available","input":{"message":"   ","awaiting":"Select a region"}},
    {"type":"tool-ask_user_options","state":"input-available","input":{"id":3,"questions":[
      {"question":"Color?","options":[{"label":"Green","value":"private"},{"label":"Red","description":"private"}]},
      {"question":"Size?","options":[{"label":"Small"},{"label":"Large"}]}
    ]}},
    {"type":"dynamic-tool","toolName":"ask_user","state":"output-available","input":{"questions":[{"question":"Continue?","options":[{"label":"Yes"}]}]},"output":{"answers":"private"}},
    {"type":"dynamic-tool","toolName":"tell_user","state":"output-available","input":{"text":"Last","id":"4"}},
    {"type":"tool-tell_user","state":"input-streaming","input":{"text":"private"}},
    {"type":"tool-ask_user_text","state":"output-error","input":{"message":"private"}},
    {"type":"tool-ask_user_options","state":"output-available","input":{"questions":"private"}},
    {"type":"tool-item_status","state":"output-available","input":{"status":"done"}},
    {"type":"tool-item_status","state":"output-available","input":{"id":-2,"status":"working"}},
    {"type":"tool-item_status","state":"output-available","input":{"id":1.5,"status":"done"}},
    {"type":"tool-item_status","state":"output-available","input":{"id":1,"status":"unknown"}},
    {"type":"tool-show_widget","state":"output-available","input":{"html":"private"}},
    {"type":"dynamic-tool","toolName":"read_chat","state":"output-available","input":{"text":"private"},"output":"private"}
  ]' where id = reply returning parts into actual;
  if actual is distinct from '[
    {"type":"text","text":"Ready","voidDisplay":"note","voidItem":1},
    {"type":"text","text":"","voidDisplay":"done","voidItem":1},
    {"type":"text","text":"","voidDisplay":"working","voidItem":2},
    {"type":"text","text":"Which version?","voidDisplay":"question","voidItem":2},
    {"type":"text","text":"Pick a date","voidDisplay":"question"},
    {"type":"text","text":"Select a region","voidDisplay":"question"},
    {"type":"text","text":"Color?\nGreen\nRed\n\nSize?\nSmall\nLarge","voidDisplay":"question","voidItem":3},
    {"type":"text","text":"Continue?\nYes","voidDisplay":"question"},
    {"type":"text","text":"Last","voidDisplay":"note"}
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
  if actual is distinct from '[{"type":"text","text":"Prompt","voidMode":"chat"}]'::jsonb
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
