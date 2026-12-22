-- Local migration-role test. Every fixture and reservation rolls back.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  reader_id uuid := gen_random_uuid();
  team uuid;
  other uuid;
  project uuid;
  owner_chat uuid := gen_random_uuid();
  peer_chat uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
  other_chat uuid := gen_random_uuid();
  prefix text := owner_chat::text || '-';
  invitation text;
  response text;
  role_name text;
  result record;
  bad text[];
begin
  if has_function_privilege('anon','public.team_sync_limit(uuid)','execute')
    or has_function_privilege('anon','public.reserve_team_messages(uuid,text[])','execute')
    or has_function_privilege('authenticated','void_plan_private.remaining_sends(uuid)','execute')
    or has_function_privilege('authenticated','void_plan_private.guard_message_sync()','execute')
    or has_function_privilege('authenticated','void_plan_private.lock_sends(uuid)','execute')
    or has_column_privilege('authenticated','void_plan_private.team_sends','published','update')
  then raise exception 'Unexpected sync permissions'; end if;

  insert into auth.users (id) values (owner_id), (peer_id), (reader_id);
  select id into strict team from public.orgs where created_by = owner_id;
  select id into strict other from public.orgs where created_by = peer_id;
  update public.orgs set sharing = true where id in (team, other);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  begin
    perform public.team_sync_limit(team);
    raise exception 'Outsider read plan status';
  exception when insufficient_privilege then null; end;
  begin
    perform public.reserve_team_messages(team, array['not a member']);
    raise exception 'Outsider reserved a batch';
  exception when insufficient_privilege then null; end;
  invitation := public.invite_link(other);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.accept_invite(invitation);
  invitation := public.invite_link(team);

  for bad in select ids from (values
    (array[]::text[]), (array[null]::text[]), (array['  ']), (array[repeat('x',201)]),
    (array_fill('id'::text,array[101])), (array[['a'],['b']])
  ) invalid(ids) loop
    begin
      perform public.reserve_team_messages(team, bad);
      raise exception 'Invalid batch accepted';
    exception when invalid_parameter_value then null; end;
  end loop;

  insert into public.projects(org_id, repo, name) values (team,'github.com/test/sync','Test') returning id into project;
  insert into public.tasks(id, project_id, org_id, status) values (owner_chat, project, team, 'ready'), (draft, project, team, 'unassigned');
  insert into public.task_chats(id,task_id,kind) values (owner_chat,owner_chat,'manager'),(draft,draft,'manager');
  insert into public.messages(id,chat_id,seq,role,parts) values
    (prefix||'draft',draft,0,'user','[]'),
    (prefix||'reply',owner_chat,0,'assistant','[]'),
    (prefix||'literal',owner_chat,1,'user','[{"text":"[done 7]"}]'),
    (prefix||'terminal',owner_chat,2,'user','[{"text":"[terminal] test"}]'),
    (prefix||'report',owner_chat,3,'user','[{"text":"[agent report] finished"}]');
  insert into public.messages(id,chat_id,seq,role,parts)
    select prefix||i, owner_chat, i+3, 'user','[{"text":"hello"}]' from generate_series(1,6)i;
  if public.reserve_team_message(team,prefix||'pending') <> 0 then raise exception 'Eighth denied'; end if;
  reset role;
  if (select count(*) from void_plan_private.team_sends where org_id = team) <> 8 then
    raise exception 'Wrong number of human messages';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  perform public.accept_invite(invitation);
  insert into public.tasks(id,project_id,org_id,status) values (peer_chat,project,team,'working');
  insert into public.task_chats(id,task_id,kind) values (peer_chat,peer_chat,'manager');
  insert into public.messages(id,chat_id,seq,role) values (prefix||'peer-reply',peer_chat,3,'assistant');
  reset role;
  if exists (select from void_plan_private.team_trials where org_id = team) then
    raise exception 'An assistant or a team join started the trial'; end if;
  set local role authenticated;
  insert into public.messages(id,chat_id,seq,role) values (prefix||'9',peer_chat,0,'user');
  if public.team_sync_limit(team) <> 0 then raise exception 'Ninth message paused sharing'; end if;
  -- Nine distinct sends before expiry leave one grant. Keep all publication
  -- checks below against the resulting exhausted team.
  reset role;
  update void_plan_private.team_trials set started_at = now() - interval '169 hours' where org_id = team;
  if not found then raise exception 'Direct human upload did not start the trial'; end if;
  set local role service_role;
  if not (public.billing_teams(owner_id)->0) @> '{"trialEndsAt":null,"freeMessagesLeft":1}' then
    raise exception 'Expired trial did not report the remaining grant'; end if;
  set local role authenticated;
  select * into strict result from public.reserve_team_messages(team,
    array[prefix||'9',prefix||'9',prefix||'10',prefix||'10',prefix||'11',prefix||'9']);
  if result.accepted <> 4 or result.seats <> 2 or public.team_sync_limit(team) <> 2 then
    raise exception 'Wrong prefix at threshold: %', result;
  end if;
  select * into strict result from public.reserve_team_messages(team,array[prefix||'10']);
  if result.accepted <> 1 or result.seats <> 2 then raise exception 'Lost accepted ID: %', result; end if;
  if public.reserve_team_message(team,prefix||'10') <> 0 then raise exception 'Single retry failed'; end if;
  if public.reserve_team_message(team,prefix||'11') <> 2 then raise exception 'Unexpected extra grant'; end if;

  foreach role_name in array array['user','assistant','system'] loop
    begin
      insert into public.messages(id,chat_id,seq,role) values (prefix||'11',peer_chat,1,role_name);
      raise exception 'Blocked team published %',role_name;
    exception when sqlstate 'PT402' then
      get stacked diagnostics response = pg_exception_detail;
      if response is distinct from '2' then raise exception 'Wrong PT402 details'; end if;
    end;
  end loop;
  begin
    insert into public.messages(id,chat_id,seq,role) values (prefix||'pending',peer_chat,1,'user');
    raise exception 'Another sender spent a pending grant';
  exception when sqlstate 'PT402' then null; end;
  begin
    insert into public.messages(id,chat_id,seq,role) values (prefix||'10',peer_chat,1,'assistant');
    raise exception 'An assistant used a human grant';
  exception when sqlstate 'PT402' then null; end;
  begin
    insert into public.messages(id,chat_id,seq,role) values (prefix||'10',peer_chat,1,'user'), (prefix||'11',peer_chat,2,'assistant');
    raise exception 'Mixed upload bypassed limit';
  exception when sqlstate 'PT402' then null; end;
  -- A rejected batch did not spend the tenth grant. No-op upserts also work.
  insert into public.messages(id,chat_id,seq,role) values (prefix||'10',peer_chat,1,'user');
  insert into public.messages(id,chat_id,seq,role) values (prefix||'10',peer_chat,1,'user')
    on conflict (id) do update set parts = excluded.parts;
  begin
    update public.messages set role='assistant' where id = prefix||'10';
    raise exception 'Role changed while paused';
  exception when sqlstate 'PT402' then null; end;
  begin
    insert into public.messages(id,chat_id,seq,role,parts) values (prefix||'10',peer_chat,1,'user','[{"text":"replacement"}]')
      on conflict (id) do update set parts = excluded.parts;
    raise exception 'Prior message replaced while paused';
  exception when sqlstate 'PT402' then null; end;
  delete from public.messages where id = prefix||'10';
  if not found then raise exception 'Delete denied'; end if;
  begin
    insert into public.messages(id,chat_id,seq,role) values (prefix||'10',peer_chat,1,'user');
    raise exception 'Deleted ID reused';
  exception when sqlstate 'PT402' then null; end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  insert into public.messages(id,chat_id,seq,role) values (prefix||'pending',owner_chat,11,'user');
  begin
    update public.messages set parts = '[{"text":"more"}]' where id = prefix||'reply';
    raise exception 'Assistant continued streaming while paused';
  exception when sqlstate 'PT402' then null; end;
  perform set_config('request.jwt.claim.sub',reader_id::text,true);
  perform public.accept_invite(invitation);
  if public.team_sync_limit(team) <> 3 or not exists (select from public.messages where id = prefix||'pending') then
    raise exception 'Lost prior history or current seat count';
  end if;

  -- A direct upload after 100 solo sends still opens a full trial on the
  -- second team. Its other messages in the same upload are also allowed.
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  select * into strict result from public.reserve_team_messages(other, array(select prefix||'solo-'||n from generate_series(1,100)n));
  if result.accepted <> 100 or result.seats <> 0 then raise exception 'Solo team capped'; end if;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  insert into public.projects(org_id, repo, name) values (other,'github.com/test/sync','Test') returning id into project;
  insert into public.tasks(id,project_id,org_id,status) values (other_chat,project,other,'working');
  insert into public.task_chats(id,task_id,kind) values (other_chat,other_chat,'manager');
  insert into public.messages(id,chat_id,seq,role) values
    (prefix||'second',other_chat,0,'user'),(prefix||'followup',other_chat,1,'user'),(prefix||'agent',other_chat,2,'assistant');
  if public.team_sync_limit(other) <> 0 or public.team_sync_limit(team) <> 3 then
    raise exception 'Direct upload blocked or another team gained its trial'; end if;
  reset role;
  update void_plan_private.team_trials set started_at = now() - interval '169 hours' where org_id = other;
  set local role authenticated;
  if public.team_sync_limit(other) <> 2 then raise exception 'Direct upload did not count'; end if;

  reset role;
  if (select count(*) from void_plan_private.team_sends where org_id = team) <> 10 then
    raise exception 'Prior message deletion or retries changed usage';
  end if;
  set local role service_role;
  insert into public.team_subscriptions(org_id,payer_id) values(team,owner_id);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  if public.team_sync_limit(team) <> 0 or public.team_sync_limit(other) <> 2 then raise exception 'Wrong team upgraded'; end if;
  insert into public.messages(id,chat_id,seq,role) values (prefix||'11',peer_chat,1,'user'), (prefix||'12',peer_chat,2,'assistant');
  update public.messages set done=true where id = prefix||'12';
  if not found then raise exception 'Paid reply could not finish'; end if;
  set local role service_role;
  delete from public.team_subscriptions where org_id=team;
  set local role authenticated;
  if public.team_sync_limit(team) <> 3 then raise exception 'Expired plan still active'; end if;
  delete from public.tasks where id=peer_chat;
  if not found then raise exception 'Task removal denied'; end if;
end;
$$;
select 'Message sync limits passed' as result;
rollback;
