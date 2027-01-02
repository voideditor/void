-- As the migration role on a scratch database, after migrations/20270101120000_edited_chat_requests.sql. A waiting message is
-- replaced in one step, in its place, by a request of its own; whatever's refused leaves it waiting, as it was. Rolls everything back.
begin;
do $$
declare
  host uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  other_member uuid := gen_random_uuid();
  team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
  chat uuid := task;
  beside uuid := gen_random_uuid(); -- another chat of the same session
  device uuid := gen_random_uuid();
  first uuid;
  later uuid;
  human uuid;
  second uuid;
  third uuid;
  retry uuid := gen_random_uuid();
  began timestamptz := now() - interval '20 minutes';
  was public.chat_inbox;
  bad record;
  sends integer;
  units bigint;
begin
  insert into auth.users(id) values (host), (peer), (other_member);
  insert into public.orgs(id, name, created_by, sharing) values (team, 'Edit test', host, true);
  insert into public.org_members(org_id, user_id, role) values (team, host, 'owner'), (team, peer, 'member'), (team, other_member, 'member');
  insert into public.devices(id, user_id, install_id, platform, arch) values (device, host, gen_random_uuid(), 'darwin', 'arm64');
  insert into public.projects(id, org_id, repo, name, created_by) values (project, team, 'github.com/test/edits', 'Demo', host);
  insert into public.tasks(id, org_id, project_id, creator_id, device_id, status) values (task, team, project, host, device, 'working');
  insert into public.task_chats(id, task_id, kind) values (chat, task, 'manager'), (beside, task, 'agent');
  update public.profiles set teammate_messages = 'ask' where id = host;

  if has_function_privilege('anon', 'public.replace_chat_message(uuid,uuid,text,uuid,uuid,uuid,uuid,uuid,uuid)', 'execute')
    or has_function_privilege('anon', 'void_private.replace_chat_message(uuid,uuid,text,uuid,uuid,uuid,uuid,uuid,uuid)', 'execute')
    or has_function_privilege('service_role', 'public.replace_chat_message(uuid,uuid,text,uuid,uuid,uuid,uuid,uuid,uuid)', 'execute')
    or not has_function_privilege('authenticated', 'public.replace_chat_message(uuid,uuid,text,uuid,uuid,uuid,uuid,uuid,uuid)', 'execute')
    or has_column_privilege('authenticated', 'public.chat_inbox', 'edited_at', 'insert,update')
    or has_column_privilege('authenticated', 'public.chat_inbox', 'original_id', 'insert,update')
    or not has_column_privilege('authenticated', 'public.chat_inbox', 'edited_at', 'select')
  then raise exception 'Unexpected privileges'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  first := public.send_chat_message(chat, 'First words', gen_random_uuid(), host, chat, device);
  later := public.send_chat_message(chat, 'Sent after it', gen_random_uuid(), host, chat, device);
  human := public.send_chat_message(chat, 'Typed by a person', gen_random_uuid());
  reset role;
  -- All of this is one moment to now(): told apart as they would be.
  update public.chat_inbox set created_at = began where id = first;
  update public.chat_inbox set created_at = began + interval '5 minutes' where id = later;
  select * into was from public.chat_inbox where id = first;
  if was.edited_at is not null or was.original_id is not null then raise exception 'A new message looks edited'; end if;
  set local role authenticated;

  -- Refused, it's left as it was: another's, a person's, to another chat or route, and words that can't be sent.
  for bad in select * from (values
    ('another member', other_member, first, chat, 'New words', host, chat, device, '42501'),
    ('its recipient', host, first, chat, 'New words', host, chat, device, '42501'),
    ('an outsider', gen_random_uuid(), first, chat, 'New words', host, chat, device, '42501'),
    ('a message that isn''t there', peer, gen_random_uuid(), chat, 'New words', host, chat, device, '42501'),
    ('a person''s message', peer, human, chat, 'New words', host, chat, device, '42501'),
    ('another chat', peer, first, beside, 'New words', host, beside, device, '42501'),
    ('another owner', peer, first, chat, 'New words', peer, chat, device, '42501'),
    ('another conversation', peer, first, chat, 'New words', host, gen_random_uuid(), device, '42501'),
    ('another device', peer, first, chat, 'New words', host, chat, gen_random_uuid(), '42501'),
    ('no words', peer, first, chat, '  ', host, chat, device, '22023'),
    ('too many words', peer, first, chat, repeat('a', 16001), host, chat, device, '22023')
  ) t(what, who, replaced, into_chat, words, owner_id, conversation, device_id, code) loop
    perform set_config('request.jwt.claim.sub', bad.who::text, true);
    begin
      perform public.replace_chat_message(bad.replaced, bad.into_chat, bad.words, gen_random_uuid(), bad.owner_id, bad.conversation, bad.device_id);
      raise exception 'Replaced: %', bad.what;
    exception when insufficient_privilege or invalid_parameter_value then
      if sqlstate <> bad.code then raise exception '% refused with %', bad.what, sqlstate; end if;
    end;
  end loop;
  reset role;
  if (select i from public.chat_inbox i where id = first) is distinct from was or (select count(*) from public.chat_inbox where org_id = team) <> 3 then
    raise exception 'A refused edit changed something';
  end if;

  -- Sharing turned off: refused by the new one's own check, the old one left.
  update public.orgs set sharing = false where id = team;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  begin
    perform public.replace_chat_message(first, chat, 'New words', gen_random_uuid(), host, chat, device);
    raise exception 'Replaced while the team shares nothing';
  exception when insufficient_privilege then null; end;
  reset role;
  if (select i from public.chat_inbox i where id = first) is distinct from was then raise exception 'Lost as sharing was off'; end if;
  update public.orgs set sharing = true where id = team;

  -- At the free team's limit: the same.
  insert into void_private.team_trials(org_id, started_at) values (team, now() - interval '169 hours')
    on conflict (org_id) do update set started_at = excluded.started_at;
  insert into void_private.team_sends(org_id, sender_id, message_id) select team, host, gen_random_uuid()::text from generate_series(1, 10);
  set local role authenticated;
  begin
    perform public.replace_chat_message(first, chat, 'New words', gen_random_uuid(), host, chat, device);
    raise exception 'Exceeded the free team limit';
  exception when sqlstate 'PT402' then null; end;
  reset role;
  if (select i from public.chat_inbox i where id = first) is distinct from was then raise exception 'Lost at the limit'; end if;
  delete from void_private.team_sends where org_id = team and sender_id = host;
  delete from void_private.team_trials where org_id = team;

  -- Replaced: the old one revoked, the new one a request of its own in its place, charged once as any message is.
  select count(*) into sends from void_private.team_sends where org_id = team;
  set local role authenticated;
  second := public.replace_chat_message(first, chat, 'Second words', retry, host, chat, device);
  if second = first or not exists (select from public.chat_inbox where id = first and status = 'revoked' and text = '')
    or not exists (select from public.chat_inbox where id = second and status = 'pending' and text = 'Second words' and via_chat and not auto_send
      and created_at = began and edited_at = now() and original_id = first and sender_id = peer and owner_id = host and device_id = device)
  then raise exception 'Not replaced in its place'; end if;
  if (select array_agg(id order by created_at, id) from public.chat_inbox where id in (second, later)) <> array[second, later] then
    raise exception 'Lost its place in the order';
  end if;
  reset role;
  if (select count(*) from void_private.team_sends where org_id = team) <> sends + 1
    or not exists (select from void_private.team_sends where org_id = team and sender_id = peer and message_id = second::text)
  then raise exception 'Not charged once'; end if;
  set local role authenticated;

  -- Asked again after a lost answer, it's the same one. That ID for other words, or for another message, is refused.
  if public.replace_chat_message(first, chat, 'Second words', retry, host, chat, device) <> second then raise exception 'Replaced twice'; end if;
  begin
    perform public.replace_chat_message(first, chat, 'Other words', retry, host, chat, device);
    raise exception 'A retry changed the words';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.replace_chat_message(later, chat, 'Second words', retry, host, chat, device);
    raise exception 'A retry took another message''s place';
  exception when invalid_parameter_value then null; end;
  if not exists (select from public.chat_inbox where id = later and status = 'pending') then raise exception 'A refused retry revoked a message'; end if;
  begin
    perform public.replace_chat_message(first, chat, 'Third words', gen_random_uuid(), host, chat, device);
    raise exception 'Replaced one that was already';
  exception when invalid_parameter_value then null; end;

  -- Edited again, it's still in the first one's place.
  third := public.replace_chat_message(second, chat, 'Third words', gen_random_uuid(), host, chat, device);
  if not exists (select from public.chat_inbox where id = third and original_id = first and created_at = began and edited_at is not null)
  then raise exception 'An edit of an edit lost where it began'; end if;

  -- Its recipient can't accept the words that were there before, in any way, and accepts the new ones by their own ID.
  perform set_config('request.jwt.claim.sub', host::text, true);
  foreach human in array array[first, second] loop
    for bad in select unnest(array['accept', 'auto', 'decline', 'deliver']) as decision loop
      begin
        perform public.respond_chat_message(human, device, bad.decision);
        raise exception 'Answered a message that was replaced: %', bad.decision;
      exception when invalid_parameter_value or insufficient_privilege then null; end;
    end loop;
  end loop;
  if not exists (select from public.chat_inbox where id = third and status = 'pending') then raise exception 'An answer to the old one reached the new one'; end if;
  perform public.respond_chat_message(third, device, 'accept');
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
    values (third::text, chat, 0, 'user', '[{"type":"text","text":"Third words"}]', peer, third);
  perform public.respond_chat_message(third, device, 'deliver');

  -- Once it's accepted or declined, it can't be changed.
  perform public.respond_chat_message(later, device, 'decline');
  perform set_config('request.jwt.claim.sub', peer::text, true);
  foreach human in array array[third, later] loop
    begin
      perform public.replace_chat_message(human, chat, 'Too late', gen_random_uuid(), host, chat, device);
      raise exception 'Replaced one already answered';
    exception when invalid_parameter_value then null; end;
  end loop;
  if exists (select from public.chat_inbox where text = 'Too late') then raise exception 'A late edit was sent'; end if;

  -- Older apps revoke, then send: as ever, the new one isn't an edit.
  first := public.send_chat_message(chat, 'From an older app', gen_random_uuid(), host, chat, device);
  perform public.revoke_chat_message(first);
  second := public.send_chat_message(chat, 'Sent again', gen_random_uuid(), host, chat, device);
  if not exists (select from public.chat_inbox where id = second and edited_at is null and original_id is null) then raise exception 'An older app''s message looks edited'; end if;

  -- Its recipient lets messages in by now: the new one goes in as any sent now does.
  reset role;
  update public.profiles set teammate_messages = 'immediate' where id = host;
  set local role authenticated;
  third := public.replace_chat_message(second, chat, 'Goes straight in', gen_random_uuid(), host, chat, device);
  perform set_config('request.jwt.claim.sub', host::text, true);
  perform public.respond_chat_message(third, device, 'auto');

  -- A member who's left can't.
  perform set_config('request.jwt.claim.sub', peer::text, true);
  first := public.send_chat_message(chat, 'Before leaving', gen_random_uuid(), host, chat, device);
  perform public.leave_org(team);
  begin
    perform public.replace_chat_message(first, chat, 'After leaving', gen_random_uuid(), host, chat, device);
    raise exception 'Replaced after leaving the team';
  exception when insufficient_privilege then null; end;
  reset role;
end;
$$;
select 'Edited chat request checks passed' as result;
rollback;
