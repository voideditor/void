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
  if (select teammate_messages from public.profiles where id = host) is distinct from 'immediate' then
    raise exception 'New profiles should accept teammate messages';
  end if;
  insert into public.orgs(id, name, created_by) values (team, 'Inbox test', host);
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
  prompt jsonb := '[{"type":"text","text":"[text 2] Hello"}]';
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
  if not exists (select 1 from public.chat_inbox where id = item and status = 'pending' and not auto_send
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
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id) values (gen_random_uuid()::text, fork, 0, 'user', prompt, peer, item);
  if (select count(*) from public.messages where inbox_id = item and sender_id = peer) <> 2 then raise exception 'Missing author'; end if;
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
