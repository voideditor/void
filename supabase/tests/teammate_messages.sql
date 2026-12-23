-- As the migration role on a scratch database. Exercise the API as each signed-in account, then roll everything back.
begin;
do $$
declare
  host uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  other_member uuid := gen_random_uuid();
  team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
  chat uuid := gen_random_uuid();
  fork uuid := gen_random_uuid();
  device uuid := gen_random_uuid();
  second_device uuid := gen_random_uuid();
begin
  perform set_config('test.host', host::text, true), set_config('test.peer', peer::text, true),
    set_config('test.member', other_member::text, true), set_config('test.team', team::text, true),
    set_config('test.task', task::text, true), set_config('test.chat', chat::text, true), set_config('test.fork', fork::text, true),
    set_config('test.device', device::text, true), set_config('test.second', second_device::text, true);
  insert into auth.users(id) values (host), (peer), (other_member);
  if (select teammate_messages from public.profiles where id = host) is distinct from 'ask' then
    raise exception 'New profiles should ask before a teammate''s message runs their agent';
  end if;
  if (select outgoing_agent_messages from public.profiles where id = host) is distinct from 'immediate' then
    raise exception 'New profiles should let an agent message a teammate without asking';
  end if;
  insert into public.orgs(id, name, created_by, sharing) values (team, 'Inbox test', host, true);
  insert into public.org_members(org_id, user_id, role)
    values (team, host, 'owner'), (team, peer, 'member'), (team, other_member, 'member');
  insert into public.devices(id, user_id, install_id, platform, arch)
    values (device, host, gen_random_uuid(), 'darwin', 'arm64'), (second_device, host, gen_random_uuid(), 'darwin', 'arm64');
  insert into public.projects(id, org_id, repo, name, created_by) values (project, team, 'github.com/test/inbox', 'Demo', host);
  insert into public.tasks(id, org_id, project_id, creator_id, device_id, status) values (task, team, project, host, device, 'working');
  insert into public.task_chats(id, task_id, kind) values (chat, task, 'manager'), (fork, task, 'agent');
end;
$$;
set local role authenticated;

-- Source attribution is optional. Only the server can attach a shared chat.
savepoint message_sources;
do $$
declare
  host uuid := current_setting('test.host')::uuid;
  peer uuid := current_setting('test.peer')::uuid;
  team uuid := current_setting('test.team')::uuid;
  device uuid := current_setting('test.device')::uuid;
  chat uuid := current_setting('test.chat')::uuid;
  src uuid := gen_random_uuid();
  conversation uuid := gen_random_uuid();
  different_team uuid := gen_random_uuid();
  different_chat uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  other_project uuid := gen_random_uuid();
  retry uuid := gen_random_uuid();
  item uuid;
  missing uuid;
  invalid record;
  prompt jsonb := '[{"type":"text","text":"Hello"}]';
begin
  if has_function_privilege('anon', 'public.send_chat_message(uuid,text,uuid,uuid,uuid,uuid,uuid,uuid)', 'execute')
    or has_column_privilege('authenticated', 'public.chat_inbox', 'source_chat_id', 'insert,update')
    or has_column_privilege('authenticated', 'public.messages', 'source_chat_id', 'insert,update')
  then raise exception 'Unexpected source privileges'; end if;
  reset role;
  insert into public.orgs(id, name, created_by, sharing) values (different_team, 'Other team', peer, true);
  insert into public.org_members(org_id, user_id, role) values (different_team, peer, 'owner');
  insert into public.projects(id, org_id, repo, name, created_by)
    values (project, team, 'github.com/test/source', 'Source', peer),
           (other_project, different_team, 'github.com/test/other', 'Other', peer);
  insert into public.tasks(id, org_id, project_id, creator_id, status)
    values (src, team, project, peer, 'working'), (different_chat, different_team, other_project, peer, 'working');
  insert into public.task_chats(id, task_id, kind, conversation_id)
    values (src, src, 'manager', conversation), (different_chat, different_chat, 'manager', null);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  item := public.send_chat_message(chat => chat, body => 'Hello', request_id => retry,
    expected_owner => host, expected_conversation => chat, expected_device => device,
    source_chat => src, source_conversation => conversation);
  if public.send_chat_message(chat, 'Hello', retry, host, chat, device, src, conversation) is distinct from item
    or not exists (select from public.chat_inbox where id = item and via_chat and source_chat_id = src)
  then raise exception 'Lost shared source or retry'; end if;
  begin
    perform public.send_chat_message(chat, 'Hello', retry, host, chat, device, chat, chat);
    raise exception 'Allowed retry to switch sources';
  exception when invalid_parameter_value then null; end;

  for invalid in select * from (values
    (chat, chat), (src, src), (src, null), (different_chat, different_chat), (different_team, different_team)
  ) ids(id, conversation_id) loop
    missing := public.send_chat_message(chat, 'Hello', gen_random_uuid(), host, chat, device, invalid.id, invalid.conversation_id);
    if not exists (select from public.chat_inbox where id = missing and via_chat and source_chat_id is null)
    then raise exception 'Unverified source exposed'; end if;
  end loop;

  perform set_config('request.jwt.claim.sub', host::text, true);
  perform public.respond_chat_message(item, device, 'accept');
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
    values (item::text, chat, 0, 'user', prompt, peer, item);
  insert into public.messages(id, chat_id, seq, role, parts) values (item::text, chat, 0, 'user', prompt)
    on conflict (id) do update set sender_id = excluded.sender_id, inbox_id = excluded.inbox_id;
  if not exists (select from public.messages where inbox_id = item and sender_id = peer and via_chat and source_chat_id = src)
  then raise exception 'Source missing from shared transcript'; end if;

  perform set_config('request.jwt.claim.sub', peer::text, true);
  update public.tasks set deleted_at = now() where id = src;
  missing := public.send_chat_message(chat, 'Hello', gen_random_uuid(), host, chat, device, src, conversation);
  if not exists (select from public.chat_inbox where id = missing and source_chat_id is null)
  then raise exception 'Deleted source exposed'; end if;
end;
$$;
rollback to message_sources;

-- Use the same two-device fixture without spending slots from the human-send tests below.
savepoint agent_requests;
do $$
declare
  host uuid := current_setting('test.host')::uuid;
  peer uuid := current_setting('test.peer')::uuid;
  team uuid := current_setting('test.team')::uuid;
  task uuid := current_setting('test.task')::uuid;
  device uuid := current_setting('test.device')::uuid;
  second_device uuid := current_setting('test.second')::uuid;
  chat uuid := current_setting('test.chat')::uuid;
  fresh uuid := gen_random_uuid();
  retry uuid := gen_random_uuid();
  item uuid;
  own uuid;
  bad record;
  prompt jsonb := '[{"type":"text","text":"Hello"}]';
begin
  if has_function_privilege('anon', 'public.send_chat_message(uuid,text,uuid,uuid,uuid,uuid)', 'execute')
    or has_column_privilege('authenticated', 'public.chat_inbox', 'via_chat', 'insert,update')
  then raise exception 'Unexpected agent send privileges'; end if;
  perform set_config('request.jwt.claim.sub', host::text, true);
  update public.profiles set teammate_messages = 'ask' where id = host;
  update public.profiles set outgoing_agent_messages = 'immediate' where id = host;
  if not exists (select from public.profiles where id = host and outgoing_agent_messages = 'immediate' and teammate_messages = 'ask')
  then raise exception 'Incoming and outgoing preferences should be independent'; end if;
  begin
    update public.profiles set outgoing_agent_messages = 'invalid' where id = host;
    raise exception 'Invalid outgoing preference accepted';
  exception when check_violation then null; end;
  begin
    perform public.send_chat_message(chat, 'Hello', retry);
    raise exception 'Human RPC allowed sending to self';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  begin
    perform public.send_chat_message(chat, 'Hello', retry, host, chat, device);
    raise exception 'Non-member sent via a chat';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  update public.profiles set outgoing_agent_messages = 'ask' where id = host;
  if found then raise exception 'Another member changed the outgoing preference'; end if;
  for bad in select * from (values
    (peer, chat, device), (host, fresh, device), (host, chat, second_device), (null, null, null)
  ) routes(owner_id, conversation_id, device_id) loop
    begin
      perform public.send_chat_message(chat, 'Hello', retry, bad.owner_id, bad.conversation_id, bad.device_id);
      raise exception 'Agent sent to an unconfirmed destination: %', bad;
    exception when insufficient_privilege then null; end;
  end loop;
  item := public.send_chat_message(chat => chat, body => 'Hello', request_id => retry,
    expected_owner => host, expected_conversation => chat, expected_device => device);
  if public.send_chat_message(chat, 'Hello', retry, host, chat, device) is distinct from item
    or not exists (select from public.chat_inbox where id = item and via_chat and not auto_send and status = 'pending'
      and owner_id = host and sender_id = peer and conversation_id = chat and device_id = device)
  then raise exception 'Bad agent request or retry'; end if;
  begin
    perform public.send_chat_message(chat, 'Hello', retry);
    raise exception 'Human retry reused an agent request';
  exception when invalid_parameter_value then null; end;
  perform set_config('request.jwt.claim.sub', current_setting('test.member'), true);
  if exists (select from public.chat_inbox where id = item) then raise exception 'Agent request visible to bystander'; end if;

  perform set_config('request.jwt.claim.sub', host::text, true);
  begin
    perform public.respond_chat_message(item, device, 'auto');
    raise exception 'Peer agent bypassed Ask';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id, via_chat)
      values (item::text, chat, 0, 'user', prompt, peer, item, true);
    raise exception 'Published an agent request before acceptance';
  exception when insufficient_privilege then null; end;
  perform public.respond_chat_message(item, device, 'accept');
  -- Older hosts omit via_chat. A replay cannot erase it either.
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
    values (item::text, chat, 0, 'user', prompt, peer, item);
  insert into public.messages(id, chat_id, seq, role, parts) values (item::text, chat, 0, 'user', prompt)
    on conflict (id) do update set sender_id = excluded.sender_id, inbox_id = excluded.inbox_id, via_chat = excluded.via_chat;
  if not exists (select from public.messages where inbox_id = item and sender_id = peer and via_chat)
  then raise exception 'Agent attribution lost'; end if;
  perform public.respond_chat_message(item, device, 'deliver');

  update public.task_chats set conversation_id = fresh where id = chat;
  update public.tasks set device_id = second_device where id = task;
  own := public.send_chat_message(chat, 'Hello', retry, host, fresh, second_device);
  if not exists (select from public.chat_inbox where id = own and via_chat and auto_send and status = 'pending'
    and sender_id = host and owner_id = host and device_id = second_device and conversation_id = fresh)
  then raise exception 'Same-account agent not routed for automatic acceptance'; end if;
  begin
    perform public.respond_chat_message(own, device, 'auto');
    raise exception 'Wrong device claimed a same-account agent request';
  exception when insufficient_privilege then null; end;
  perform public.respond_chat_message(own, second_device, 'auto');
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id, via_chat)
    values (own::text, chat, 1, 'user', prompt, host, own, true);
  perform public.respond_chat_message(own, second_device, 'deliver');
  reset role;
  if (select count(*) from void_plan_private.team_sends where org_id = team) <> 2
    or not exists (select from void_plan_private.team_sends where org_id = team and sender_id = peer and message_id = item::text and published)
    or not exists (select from void_plan_private.team_sends where org_id = team and sender_id = host and message_id = own::text and published)
  then raise exception 'Wrong account or charge count for agent sends'; end if;
  set local role authenticated;
  -- A local chat-to-chat message made offline may have no sender attribution.
  insert into public.messages(id, chat_id, seq, role, parts, via_chat) values (gen_random_uuid()::text, chat, 2, 'user', prompt, true);
  if not exists (select from public.messages where chat_id = chat and seq = 2 and sender_id is null and inbox_id is null and via_chat)
  then raise exception 'Lost local chat marker'; end if;
  update public.profiles set teammate_messages = 'immediate' where id = host;

  perform set_config('request.jwt.claim.sub', peer::text, true);
  begin
    perform public.send_chat_message(chat, 'Hello', retry, host, chat, device);
    raise exception 'Agent retry ignored a changed destination';
  exception when insufficient_privilege then null; end;
  begin
    perform public.send_chat_message(chat, 'Hello', retry, host, fresh, second_device);
    raise exception 'Agent reused an old retry key for a new destination';
  exception when invalid_parameter_value then null; end;
  item := public.send_chat_message(chat, 'Revoke', gen_random_uuid(), host, fresh, second_device);
  perform public.revoke_chat_message(item);
  if not exists (select from public.chat_inbox where id = item and status = 'revoked' and text = '')
  then raise exception 'Failed to revoke an agent request'; end if;
  item := public.send_chat_message(chat, 'Automatic', gen_random_uuid(), host, fresh, second_device);
  perform set_config('request.jwt.claim.sub', host::text, true);
  perform public.respond_chat_message(item, second_device, 'auto');
end;
$$;
rollback to agent_requests;

do $$
declare
  host uuid := current_setting('test.host')::uuid;
  peer uuid := current_setting('test.peer')::uuid;
  team uuid := current_setting('test.team')::uuid;
  other_member uuid := current_setting('test.member')::uuid;
  device uuid := current_setting('test.device')::uuid;
  second_device uuid := current_setting('test.second')::uuid;
  task uuid := current_setting('test.task')::uuid;
  chat uuid := current_setting('test.chat')::uuid;
  fork uuid := current_setting('test.fork')::uuid;
  retry uuid := gen_random_uuid();
  item uuid;
  later uuid;
  verified uuid;
  prompt jsonb := '[{"type":"text","text":"Hello"}]';
begin
  -- Start the review cases with an explicit Ask preference.
  perform set_config('request.jwt.claim.sub', host::text, true);
  update public.profiles set teammate_messages = 'ask' where id = host;
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  begin
    perform public.send_chat_message(chat, 'Outsider', retry);
    raise exception 'Non-member sent a message';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  update public.profiles set teammate_messages = 'immediate' where id = host;
  if found then raise exception 'Another member set the preference'; end if;
  begin
    perform public.send_chat_message(chat, repeat('a', 16001), retry);
    raise exception 'Long prompt accepted';
  exception when invalid_parameter_value then null; end;
  item := public.send_chat_message(chat, 'Hello', retry);
  if item = retry or public.send_chat_message(chat, 'Hello', retry) <> item then raise exception 'Bad retry id'; end if;
  if not exists (select 1 from public.chat_inbox where id = item and status = 'pending' and not auto_send and not via_chat
      and sender_id = peer and owner_id = host and device_id = device and conversation_id = chat) then
    raise exception 'Sender, preference, or routing incorrect';
  end if;
  begin
    perform public.send_chat_message(chat, 'Changed', retry);
    raise exception 'A retry changed the prompt';
  exception when invalid_parameter_value then null; end;
  begin
    update public.chat_inbox set status = 'accepted' where id = item;
    raise exception 'Allowed direct write';
  exception when insufficient_privilege then null; end;
  begin
    perform public.respond_chat_message(item, device, 'accept');
    raise exception 'Sender approved their own prompt';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', current_setting('test.member'), true);
  if exists (select 1 from public.chat_inbox where id = item) then raise exception 'Other member saw a request'; end if;

  perform set_config('request.jwt.claim.sub', host::text, true);
  update public.profiles set teammate_messages = 'immediate' where id = host;
  begin
    perform public.respond_chat_message(item, device, 'auto');
    raise exception 'Ask request became automatic';
  exception when insufficient_privilege then null; end;
  begin
    perform public.respond_chat_message(item, second_device, 'accept');
    raise exception 'Wrong device claimed request';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id) values (item::text, chat, 0, 'user', prompt, peer, item);
    raise exception 'Published before acceptance';
  exception when insufficient_privilege then null; end;
  perform public.respond_chat_message(item, device, 'accept');
  perform public.respond_chat_message(item, device, 'accept');
  perform set_config('request.jwt.claim.sub', peer::text, true);
  begin
    perform public.revoke_chat_message(item);
    raise exception 'Sender revoked a claimed prompt';
  exception when invalid_parameter_value then null; end;
  perform set_config('request.jwt.claim.sub', host::text, true);
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id) values (item::text, chat, 0, 'user', prompt, peer, item);
  perform public.respond_chat_message(item, device, 'deliver');
  verified := item;
  -- The host cannot relabel a human message when copying it into a fork.
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id, via_chat)
    values (gen_random_uuid()::text, fork, 0, 'user', prompt, peer, item, true);
  if (select count(*) from public.messages where inbox_id = item and sender_id = peer and not via_chat) <> 2
  then raise exception 'Wrong human attribution'; end if;
  reset role;
  if (select count(*) from void_plan_private.team_sends where org_id = team) <> 1
    or not exists (select from void_plan_private.team_sends where org_id = team and sender_id = peer and message_id = item::text and published)
    or exists (select from void_plan_private.team_trials where org_id = team) then
    raise exception 'Retry or publication charged the wrong account or started the trial';
  end if;
  set local role authenticated;
  begin
    update public.messages set parts = '[{"type":"text","text":"Changed"}]' where id = item::text;
    raise exception 'Edited a teammate prompt';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.messages(id, chat_id, seq, role, sender_id) values (gen_random_uuid()::text, chat, 1, 'user', peer);
    raise exception 'Forged a teammate prompt';
  exception when insufficient_privilege then null; end;
  -- New local user, old app, and generated prompts can coexist.
  insert into public.messages(id, chat_id, seq, role, sender_id) values (gen_random_uuid()::text, chat, 1, 'user', host);
  update public.tasks set status = 'unassigned' where id = task;
  insert into public.messages(id, chat_id, seq, role) values (gen_random_uuid()::text, chat, 2, 'user');
  insert into public.messages(id, chat_id, seq, role, is_app) values (gen_random_uuid()::text, chat, 3, 'user', true);

  perform set_config('request.jwt.claim.sub', peer::text, true);
  begin
    perform public.send_chat_message(chat, 'Unassigned', gen_random_uuid(), host, chat, device);
    raise exception 'Agent sent to an unassigned task';
  exception when insufficient_privilege then null; end;
  item := public.send_chat_message(chat, 'Automatic', gen_random_uuid());
  later := public.send_chat_message(chat, 'Another', gen_random_uuid());
  perform set_config('request.jwt.claim.sub', host::text, true);
  perform public.respond_chat_message(item, device, 'auto');
  update public.profiles set teammate_messages = 'ask' where id = host;
  begin
    perform public.respond_chat_message(later, device, 'auto');
    raise exception 'Preference revocation ignored';
  exception when insufficient_privilege then null; end;
  update public.task_chats set conversation_id = gen_random_uuid() where id = chat;
  if (select count(*) from public.chat_inbox where id in (item, later) and status = 'declined') <> 2 then
    raise exception 'Reset left requests open';
  end if;

  perform set_config('request.jwt.claim.sub', peer::text, true);
  item := public.send_chat_message(chat, 'Decline', gen_random_uuid());
  later := public.send_chat_message(chat, 'Withdraw this one', gen_random_uuid());
  if has_function_privilege('anon', 'public.revoke_chat_message(uuid)', 'execute') then
    raise exception 'Anonymous revoke granted';
  end if;
  perform set_config('request.jwt.claim.sub', other_member::text, true);
  begin
    perform public.revoke_chat_message(later);
    raise exception 'Another team member revoked a request';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', host::text, true);
  begin
    perform public.revoke_chat_message(later);
    raise exception 'Host revoked another member’s request';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  perform public.revoke_chat_message(later);
  perform public.revoke_chat_message(later);
  perform set_config('request.jwt.claim.sub', host::text, true);
  if not exists (select from public.chat_inbox where id = later and status = 'revoked' and text = '')
      or not exists (select from public.chat_inbox where id = item and status = 'pending' and text = 'Decline') then
    raise exception 'Revoke failed to clear only the requested message';
  end if;
  begin
    perform public.respond_chat_message(later, device, 'accept');
    raise exception 'Revoked message was accepted';
  exception when invalid_parameter_value then null; end;
  perform public.respond_chat_message(item, device, 'decline');
  perform set_config('request.jwt.claim.sub', other_member::text, true);
  if not exists (select from public.chat_inbox where id = item and status = 'declined' and text = 'Decline' and sender_id = peer)
      or exists (select from public.chat_inbox where id = later) then
    raise exception 'Teammate should see only the explicit decline';
  end if;
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  if exists (select from public.chat_inbox where id = item) then raise exception 'Outsider saw a decline'; end if;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  begin
    perform public.revoke_chat_message(item);
    raise exception 'Sender revoked a declined message';
  exception when invalid_parameter_value then null; end;
  perform set_config('request.jwt.claim.sub', host::text, true);
  begin
    perform public.respond_chat_message(item, device, 'accept');
    raise exception 'Declined prompt was revived';
  exception when invalid_parameter_value then null; end;
  update public.tasks set device_id = null where id = task;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  begin
    perform public.send_chat_message(chat, 'Not on a device', gen_random_uuid());
    raise exception 'Routed to no device';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', host::text, true);
  update public.tasks set device_id = device where id = task;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  item := public.send_chat_message(chat, 'Before moving', gen_random_uuid());
  perform set_config('request.jwt.claim.sub', host::text, true);
  update public.tasks set device_id = second_device where id = task;
  update public.tasks set device_id = device where id = task;
  if not exists (select 1 from public.chat_inbox where id = item and status = 'declined') then raise exception 'Transfer left request open'; end if;
  perform set_config('request.jwt.claim.sub', other_member::text, true);
  if exists (select from public.chat_inbox where id = item) then raise exception 'Moving the task disclosed a private request'; end if;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  item := public.send_chat_message(chat, 'Before leaving', gen_random_uuid());
  perform public.leave_org(current_setting('test.team')::uuid);
  perform set_config('request.jwt.claim.sub', host::text, true);
  begin
    perform public.respond_chat_message(item, device, 'accept');
    raise exception 'Removed member’s request still valid';
  exception when insufficient_privilege then null; end;
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
    values (verified::text, chat, 4, 'user', prompt, peer, verified)
    on conflict (id) do update set seq = excluded.seq, sender_id = excluded.sender_id, inbox_id = excluded.inbox_id;
  if not exists (select 1 from public.messages where id = verified::text and seq = 4 and sender_id = peer) then
    raise exception 'Sender lost after leaving';
  end if;
  delete from public.task_chats where id = chat;
  insert into public.task_chats(id, task_id, kind) values (chat, task, 'manager');
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
    values (verified::text, chat, 0, 'user', prompt, peer, verified);
  if not exists (select 1 from public.messages where id = verified::text and sender_id is null and inbox_id is null) then
    raise exception 'Unverified sender after sharing again';
  end if;

  -- Give the team one remaining send. A last-slot retry is allowed, a new request is not.
  update public.tasks set status = 'working' where id = task;
  reset role;
  update void_plan_private.team_trials set started_at = now() - interval '169 hours' where org_id = team;
  if not found then raise exception 'Second sender did not start the team trial'; end if;
  insert into void_plan_private.team_sends(org_id, sender_id, message_id)
    select team, host, gen_random_uuid()::text from generate_series(1, 9 - (select count(*) from void_plan_private.team_sends where org_id = team));
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', other_member::text, true);
  item := public.send_chat_message(chat, 'Hello', retry);
  if public.send_chat_message(chat, 'Hello', retry) <> item then raise exception 'Final-slot retry failed'; end if;
  begin
    perform public.send_chat_message(chat, 'Over quota', gen_random_uuid());
    raise exception 'Exceeded free team quota';
  exception when sqlstate 'PT402' then null; end;
  begin
    perform public.send_chat_message(chat, 'Over quota', gen_random_uuid(), host, chat, device);
    raise exception 'Agent exceeded free team quota';
  exception when sqlstate 'PT402' then null; end;
  if exists (select 1 from public.chat_inbox where text = 'Over quota' and chat_id = chat) then
    raise exception 'Refused inbox message persisted';
  end if;
  perform set_config('request.jwt.claim.sub', host::text, true);
  perform public.respond_chat_message(item, device, 'accept');
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
    values (item::text, chat, 1, 'user', prompt, other_member, item);
  begin
    insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
      values (gen_random_uuid()::text, fork, 1, 'user', prompt, other_member, item);
    raise exception 'Copied a prompt while sync was paused';
  exception when sqlstate 'PT402' then null; end;
  reset role;
  if (select count(*) from void_plan_private.team_sends where org_id = team) <> 10
    or not exists (select from void_plan_private.team_sends where org_id = team and sender_id = other_member and message_id = item::text and published) then
    raise exception 'Final publication missing or charged twice';
  end if;
end;
$$;
select 'Teammate messaging checks passed' as result;
rollback;
