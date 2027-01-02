-- As the migration role on a scratch database, after migrations/20261226030000_move_shared_chats.sql. A shared chat moved to
-- another of its creator's sessions in the team keeps its messages, and what teammates sent it goes with it; it goes nowhere
-- else. Rolls everything back.
begin;
do $$
declare
  host uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  other_member uuid := gen_random_uuid();
  team uuid := gen_random_uuid();
  other_team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  other_project uuid := gen_random_uuid();
  device uuid := gen_random_uuid();
  second_device uuid := gen_random_uuid();
  a uuid := gen_random_uuid(); -- the session it leaves
  c uuid := gen_random_uuid(); -- the one it joins
  far uuid := gen_random_uuid(); -- one of theirs on another computer
  elsewhere uuid := gen_random_uuid(); -- one of theirs in another team
  peers uuid := gen_random_uuid(); -- a teammate's
  x uuid := gen_random_uuid(); -- the chat that moves
  accepted uuid;
  waiting uuid;
  withdrawn uuid;
  refused uuid;
  target record;
  n integer;
  hello jsonb := '[{"type":"text","text":"Hello"}]';
begin
  insert into auth.users(id) values (host), (peer), (other_member);
  insert into public.orgs(id, name, created_by, sharing) values (team, 'Move test', host, true), (other_team, 'Other team', host, true);
  insert into public.org_members(org_id, user_id, role) values (team, host, 'owner'), (team, peer, 'member'),
    (team, other_member, 'member'), (other_team, host, 'owner');
  insert into public.devices(id, user_id, install_id, platform, arch)
    values (device, host, gen_random_uuid(), 'darwin', 'arm64'), (second_device, host, gen_random_uuid(), 'darwin', 'arm64');
  insert into public.projects(id, org_id, repo, name, created_by)
    values (project, team, 'github.com/test/move', 'Demo', host), (other_project, other_team, 'github.com/test/move', 'Demo', host);
  insert into public.tasks(id, org_id, project_id, creator_id, device_id, status) values
    (a, team, project, host, device, 'ready'), (c, team, project, host, device, 'ready'), (far, team, project, host, second_device, 'ready'),
    (elsewhere, other_team, other_project, host, device, 'ready'), (peers, team, project, peer, null, 'ready');
  insert into public.task_chats(id, task_id, kind) values (a, a, 'manager'), (c, c, 'manager'), (x, a, 'agent');
  if has_function_privilege('authenticated', 'void_private.move_chat()', 'execute') then raise exception 'Anyone can call move_chat'; end if;
  set local role authenticated;

  -- In the chat before it moves: its creator's message, a teammate's taken in, one declined, and two still waiting.
  perform set_config('request.jwt.claim.sub', peer::text, true);
  accepted := public.send_chat_message(x, 'Hello', gen_random_uuid());
  refused := public.send_chat_message(x, 'Not now', gen_random_uuid());
  waiting := public.send_chat_message(x, 'Still waiting', gen_random_uuid());
  withdrawn := public.send_chat_message(x, 'Never mind', gen_random_uuid());
  perform set_config('request.jwt.claim.sub', host::text, true);
  insert into public.messages(id, chat_id, seq, role, parts) values ('move-1-' || x, x, 0, 'user', hello);
  perform public.respond_chat_message(accepted, device, 'accept');
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id) values (accepted::text, x, 1, 'user', hello, peer, accepted);
  perform public.respond_chat_message(accepted, device, 'deliver');
  perform public.respond_chat_message(refused, device, 'decline');

  -- Nobody else moves it, and it goes to no one else's session, no other team's and none that isn't there.
  perform set_config('request.jwt.claim.sub', peer::text, true);
  update public.task_chats set task_id = peers where id = x;
  get diagnostics n = row_count;
  if n > 0 then raise exception 'A teammate took the chat'; end if;
  perform set_config('request.jwt.claim.sub', host::text, true);
  for target in select * from (values (peers, 'a teammate''s session'), (elsewhere, 'another team'), (gen_random_uuid(), 'no session')) t(id, what) loop
    begin
      insert into public.task_chats(id, task_id, kind) values (x, target.id, 'agent') on conflict (id) do update set task_id = excluded.task_id;
      raise exception 'Moved to %', target.what;
    exception when insufficient_privilege then null; end;
  end loop;
  -- Nor by the server, which row security doesn't hold back.
  reset role;
  for target in select * from (values (peers, 'a teammate''s session'), (elsewhere, 'another team')) t(id, what) loop
    begin
      update public.task_chats set task_id = target.id where id = x;
      raise exception 'The server moved it to %', target.what;
    exception when insufficient_privilege then null; end;
  end loop;
  if (select task_id from public.task_chats where id = x) <> a or exists (select from public.chat_inbox where chat_id = x and task_id <> a) then
    raise exception 'A refused move changed something';
  end if;
  set local role authenticated;

  -- Moved as the app sends it, among the rows of the session it joins, every column again.
  insert into public.task_chats(id, task_id, conversation_id, kind, ordinal, title, branch)
    values (c, c, null, 'manager', 0, 'Joined', null), (x, c, null, 'agent', 1, 'Moved', 'moved')
    on conflict (id) do update set id = excluded.id, task_id = excluded.task_id, conversation_id = excluded.conversation_id,
      kind = excluded.kind, ordinal = excluded.ordinal, title = excluded.title, branch = excluded.branch;
  if not exists (select from public.task_chats where id = x and task_id = c and title = 'Moved' and ordinal = 1) then raise exception 'Not moved'; end if;
  if (select array_agg(id order by seq) from public.messages where chat_id = x) <> array['move-1-' || x, accepted::text]
    or not exists (select from public.messages where id = accepted::text and sender_id = peer and inbox_id = accepted) then
    raise exception 'Its messages, or whose they are, changed as it moved';
  end if;
  -- Said after that, it goes up; the teammate's message can still take another place and stay theirs.
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id) values
    ('move-2-' || x, x, 1, 'user', hello, null, null), (accepted::text, x, 2, 'user', hello, peer, accepted)
    on conflict (id) do update set seq = excluded.seq, sender_id = excluded.sender_id, inbox_id = excluded.inbox_id;
  if not exists (select from public.messages where id = accepted::text and seq = 2 and sender_id = peer) then raise exception 'Lost whose message it was'; end if;

  -- What it left goes, and takes nothing of it along.
  delete from public.tasks where id = a;
  if exists (select from public.task_chats where id = a) or (select count(*) from public.messages where chat_id = x) <> 3 then
    raise exception 'The session it left took its messages down, or stayed';
  end if;

  -- Who sent a request sees it as before, and can take it back; the team sees the declined one alone.
  perform set_config('request.jwt.claim.sub', peer::text, true);
  if (select count(*) from public.chat_inbox where chat_id = x and task_id = c) <> 4 then raise exception 'The sender lost a request'; end if;
  perform public.revoke_chat_message(withdrawn);
  perform set_config('request.jwt.claim.sub', other_member::text, true);
  if (select array_agg(id) from public.chat_inbox where chat_id = x) is distinct from array[refused] then raise exception 'The team sees the wrong requests'; end if;
  -- And the one that waited is taken in where it is now, under its sender's name.
  perform set_config('request.jwt.claim.sub', host::text, true);
  perform public.respond_chat_message(waiting, device, 'accept');
  insert into public.messages(id, chat_id, seq, role, parts, sender_id, inbox_id)
    values (waiting::text, x, 3, 'user', '[{"type":"text","text":"Still waiting"}]', peer, waiting);
  perform public.respond_chat_message(waiting, device, 'deliver');
  if not exists (select from public.messages where id = waiting::text and sender_id = peer and inbox_id = waiting) then raise exception 'Lost the sender of a request taken in after the move'; end if;

  -- To a session on another computer, what still waits is closed: it was for the computer it left, even if it's back there.
  perform set_config('request.jwt.claim.sub', peer::text, true);
  waiting := public.send_chat_message(x, 'For that computer', gen_random_uuid());
  perform set_config('request.jwt.claim.sub', host::text, true);
  update public.task_chats set task_id = far where id = x;
  update public.task_chats set task_id = c where id = x;
  if not exists (select from public.chat_inbox where id = waiting and status = 'declined' and not share_decline and task_id = c)
    or not exists (select from public.chat_inbox where id = accepted and status = 'delivered') then raise exception 'A request outlived a change of computer'; end if;

  -- What else a row keeps, it still keeps; and nothing moves in a team that doesn't share.
  begin
    update public.task_chats set id = gen_random_uuid() where id = x;
    raise exception 'A chat changed its id';
  exception when insufficient_privilege then null; end;
  begin
    update public.messages set chat_id = c where id = 'move-1-' || x;
    raise exception 'A message changed its chat';
  exception when insufficient_privilege then null; end;
  perform public.set_team_sharing(team, false);
  begin
    update public.task_chats set task_id = far where id = x;
    get diagnostics n = row_count;
    if n > 0 then raise exception 'Moved while the team doesn''t share'; end if;
  exception when insufficient_privilege then null; end;
end;
$$;
select 'Moved chat checks passed' as result;
rollback;
