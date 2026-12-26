-- Run in a LOCAL, disposable database with at least two synthetic users.
begin;
do $$
declare
  users uuid[] := array(select id from auth.users order by id limit 2);
  me uuid := users[1];
  peer uuid := users[2];
  team uuid;
  project uuid;
  task uuid := gen_random_uuid();
  chat uuid := gen_random_uuid();
  install uuid := gen_random_uuid();
  token text;
  used bigint;
  response text;
begin
  if peer is null then raise exception 'Two accounts required'; end if;
  if exists(select from pg_namespace where nspname in ('void_access','void_plan_private','void_chat_private','void_git_private','private')) then
    raise exception 'What only the server touches belongs in void_private'; end if;
  if exists(select from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
    and (not c.relrowsecurity or has_table_privilege('anon',c.oid,'select,insert,update,delete,truncate')
      or has_table_privilege('authenticated',c.oid,'truncate,trigger,references'))) then
    raise exception 'Unexpected table privileges'; end if;
  if has_column_privilege('authenticated','public.profiles','github_id','update')
    or has_table_privilege('authenticated','void_private.usage_windows','insert,update,select')
    or has_function_privilege('anon','public.create_team(text)','execute')
    or has_function_privilege('authenticated','void_private.charge(uuid,text,text,bigint,bigint,bigint,bigint)','execute')
    or exists(select from pg_proc p where p.pronamespace='public'::regnamespace and p.prosecdef
      and (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute')))
    then raise exception 'Unexpected privileged API'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', me::text,true);
  perform public.device_seen(install, 'darwin', 'arm64', null, 'test');
  perform public.device_seen(install, 'darwin', 'arm64', null, 'test');
  select public.create_team('Test') into team;
  perform public.set_team_sharing(team, true);
  select public.invite_link(team) into token;
  if not exists(select from public.my_orgs() where id=team and role='owner') then raise exception 'Team missing'; end if;
  insert into public.projects(org_id,repo,name) values(team,'github.com/test/test','Test') returning id into project;
  insert into public.tasks(id,project_id,org_id) values(task,project,team);
  insert into public.task_chats(id,task_id,kind) values(chat,task,'manager');
  insert into public.messages(id,chat_id,seq,role,parts) values(chat::text,chat,1,'user','[]');
  reset role;
  select writes into used from void_private.usage_windows where subject=me and scope='hourly write';
  set local role authenticated;
  insert into public.messages(id,chat_id,seq,role,parts) values(chat::text,chat,1,'user','[{}]')
    on conflict (id) do update set parts=excluded.parts;
  begin
    update public.messages set parts=jsonb_build_array(repeat('x',1048576)) where id=chat::text;
    raise exception 'Oversized payload accepted';
  exception when sqlstate 'PT413' then null; end;
  begin
    update public.projects set name='X'||repeat(' ',1000) where id=project;
    raise exception 'Padded name accepted';
  exception when sqlstate 'PT413' then null; end;
  begin
    perform public.set_task_ranks((select jsonb_agg('{}'::jsonb) from generate_series(1,1001)));
    raise exception 'Rank batch accepted';
  exception when sqlstate 'PT413' then null; end;
  reset role;
  if (select writes from void_private.usage_windows where subject=me and scope='hourly write') is distinct from used+1 then
    raise exception 'Upsert was not billed exactly once'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  if exists (select from public.messages where chat_id=chat) or exists(select from public.profiles where id=me) then
    raise exception 'Private rows visible to another user'; end if;
  perform public.accept_invite(token);
  if not exists (select from public.messages where chat_id=chat) then raise exception 'Missing shared messages'; end if;
  update public.messages set parts='[]' where chat_id=chat;
  if found then raise exception 'Peer changed messages'; end if;
  perform set_config('request.jwt.claim.sub',me::text,true);
  update public.tasks set deleted_at=now() where id=task;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  if exists (select from public.messages where chat_id=chat) or exists(select from public.task_chats where id=chat)
    or exists(select from public.tasks where id=task) then raise exception 'Removed task visible'; end if;
  perform set_config('request.jwt.claim.sub',me::text,true);
  update public.tasks set deleted_at=null where id=task;
  reset role;
  update void_private.usage_windows set writes=2000 where subject=me and scope='per-minute write';
  set local role authenticated;
  perform public.remove_member(team,peer);
  perform set_config('request.jwt.claim.sub',peer::text,true);
  if exists(select from public.messages where chat_id=chat) then raise exception 'Removed member could read messages'; end if;
  begin
    perform public.accept_invite(token);
    raise exception 'Stale link still valid' using errcode='XX000';
  exception when raise_exception then null; end;
  reset role;

  update void_private.usage_windows set writes=1999 where subject=me and scope='per-minute write';
  perform set_config('request.jwt.claim.sub',me::text,true);
  set local role authenticated;
  begin
    insert into public.messages(id,chat_id,seq,role) values(chat::text||'a',chat,2,'user'),(chat::text||'b',chat,3,'user');
    raise exception 'Failed to limit a bulk insert';
  exception when sqlstate 'PT429' then
    get stacked diagnostics response = pg_exception_detail;
    if response::int not between 1 and 60 then raise exception 'Bad retry duration'; end if;
  end;
  if (select count(*) from public.messages where chat_id=chat) <> 1 then raise exception 'Partial write'; end if;
  update public.messages set done=true where chat_id=chat;
  begin
    update public.messages set done=false where chat_id=chat;
    raise exception 'Failed to limit update';
  exception when sqlstate 'PT429' then null; end;
  delete from public.tasks where id=task;
  if not found then raise exception 'Could not unshare while throttled'; end if;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  perform public.create_team('Independent');
  reset role;
  update void_private.usage_windows set started=started-interval '1 minute' where subject=me and scope='per-minute write';
  perform set_config('request.jwt.claim.sub',me::text,true);
  set local role authenticated;
  update public.profiles set analytics_enabled=true where id=me;
  if public.invite_link(team) is not distinct from token then raise exception 'Invite did not rotate'; end if;
  reset role;
  update void_private.usage_windows set bytes=134217728 where subject=me and scope='daily data growth';
  set local role authenticated;
  begin
    perform public.create_team('Growth');
    raise exception 'Failed to limit daily growth';
  exception when sqlstate 'PT429' then null; end;
  reset role;
  update void_private.usage_windows set bytes=0 where subject=me and scope='daily data growth';
  update void_private.usage_windows set writes=10 where subject=me and scope='daily orgs creation';
  set local role authenticated;
  begin
    perform public.create_team('Extra');
    raise exception 'Failed to limit daily team creation';
  exception when sqlstate 'PT429' then null; end;
  reset role;
  update void_private.usage_windows set bytes=536870912 where subject=me and scope='hourly write';
  set local role authenticated;
  begin
    perform public.create_team('Too much');
    raise exception 'Failed to limit bytes via RPC';
  exception when sqlstate 'PT429' then null; end;
  reset role;

  set local role anon;
  perform public.send_enterprise_inquiry('Name','test@example.invalid','Role');
  perform public.send_enterprise_inquiry('Name','TEST@example.invalid','Role');
  reset role;
  if (select count(*) from public.enterprise_inquiries where email='test@example.invalid') <> 1 then
    raise exception 'Inquiry deduplication failed'; end if;
  insert into public.enterprise_inquiries(name,email,role) select 'Name',n||'@example.invalid','Role' from generate_series(1,59)n;
  set local role anon;
  begin
    perform public.send_enterprise_inquiry('Name','overflow@example.invalid','Role');
    raise exception 'Inquiry limit failed';
  exception when sqlstate 'PT429' then null; end;
end;
$$;
rollback;
select 'Database guardrails passed' as result;
