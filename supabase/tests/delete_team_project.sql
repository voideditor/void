-- On a scratch database as the migration role, with Vault installed.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  member_id uuid := gen_random_uuid();
  team uuid := gen_random_uuid();
  other_team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  sibling uuid := gen_random_uuid();
  elsewhere uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
  chat uuid := gen_random_uuid();
  marker public.projects;
  secret_ids uuid[];
begin
  if has_function_privilege('anon', 'public.delete_team_project(uuid,uuid)', 'execute')
    or has_function_privilege('anon', 'void_access.delete_team_project(uuid,uuid)', 'execute')
    or (select prosecdef from pg_proc where oid = 'public.delete_team_project(uuid,uuid)'::regprocedure)
    or has_table_privilege('authenticated', 'public.projects', 'delete')
    or has_column_privilege('authenticated', 'public.projects', 'deleted_before', 'insert,update') then
    raise exception 'Too much access to project deletion';
  end if;

  insert into auth.users (id) values (owner_id), (member_id);
  insert into public.orgs (id, name, created_by) values (team, 'Team', owner_id), (other_team, 'Other', owner_id);
  insert into public.org_members (org_id, user_id, role)
    values (team, owner_id, 'owner'), (team, member_id, 'member'), (other_team, owner_id, 'owner');
  insert into public.projects (id, org_id, name, repo, created_by) values
    (project, team, 'Private name', 'github.com/test/demo', owner_id),
    (sibling, team, 'Second', 'github.com/test/second', owner_id),
    (elsewhere, other_team, 'Same repo', 'github.com/test/demo', owner_id);
  insert into public.tasks (id, org_id, project_id, creator_id) values (task, team, project, owner_id);
  insert into public.task_chats (id, task_id, kind) values (chat, task, 'manager');
  insert into public.messages (id, chat_id, seq, role) values (chat::text, chat, 0, 'assistant');
  insert into public.pr_bots (org_id, project_id, name, color) values (team, project, 'Checks', 'green');
  insert into public.memories (org_id, project_id, created_by, name, content) values (team, project, owner_id, 'Example', 'Example');
  insert into public.memory_preferences (org_id, project_id, user_id) values (team, project, owner_id);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.set_project_git_instruction(project, '{"commits":true}');
  perform public.save_project_key(team, project, 'API_KEY', 'first', null);
  perform public.save_project_key(team, sibling, 'API_KEY', 'second', null);
  perform public.save_project_key(other_team, elsewhere, 'API_KEY', 'third', null);
  begin
    perform public.delete_team_project(other_team, project);
    raise exception 'Mismatched team and project deleted';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub', member_id::text, true);
  begin
    perform public.delete_team_project(other_team, elsewhere);
    raise exception 'Nonmember deleted a project';
  exception when insufficient_privilege then null; end;
  perform public.save_project_key(team, project, 'MEMBER_TOKEN', 'fourth', null);
  reset role;
  select array_agg(vault_id) into secret_ids from void_access.project_keys where project_id = project;
  if cardinality(secret_ids) is distinct from 2 then raise exception 'Expected two fixture keys'; end if;

  -- A member can delete a project even when someone else created it.
  set local role authenticated;
  perform public.delete_team_project(team, project);
  reset role;
  if exists (select from public.projects where id = project)
    or exists (select from public.tasks where id = task)
    or exists (select from public.task_chats where id = chat)
    or exists (select from public.messages where chat_id = chat)
    or exists (select from public.memories where project_id = project)
    or exists (select from public.memory_preferences where project_id = project)
    or exists (select from public.pr_bots where project_id = project)
    or exists (select from void_access.project_keys where project_id = project)
    or exists (select from vault.secrets where id = any(secret_ids)) then
    raise exception 'Deleted project data remains';
  end if;

  set local role authenticated;
  select * into strict marker from public.projects where org_id = team and repo = 'github.com/test/demo';
  if marker.removed_at is null or marker.deleted_before is distinct from marker.removed_at
    or marker.created_by is not null or marker.git_project_settings <> '{}' or marker.name <> 'demo' then
    raise exception 'Invalid deletion marker';
  end if;
  begin
    perform public.delete_team_project(team, marker.id);
    raise exception 'Deleted an inactive project';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.tasks (id, org_id, project_id, created_at) values (task, team, marker.id, clock_timestamp());
    raise exception 'A stale client published into a deleted project';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.pr_bots (org_id, project_id, name, color) values (team, marker.id, 'Checks', 'green');
    raise exception 'Created bot on inactive project';
  exception when insufficient_privilege then null; end;

  update public.projects set removed_at = null where id = marker.id;
  begin
    perform public.delete_team_project(team, project);
    raise exception 'Old deletion request accepted after re-add';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.tasks (id, org_id, project_id, created_at) values (task, team, marker.id, marker.deleted_before);
    raise exception 'Replayed task predating project deletion';
  exception when insufficient_privilege then null; end;
  if exists (select from public.read_project_keys(team, marker.id)) then raise exception 'Re-add restored keys'; end if;
  insert into public.tasks (id, org_id, project_id, created_at) values (gen_random_uuid(), team, marker.id, clock_timestamp());
  perform public.save_project_key(team, marker.id, 'API_KEY', 'new', null);

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  if (select value from public.read_project_keys(team, sibling)) is distinct from 'second'
    or (select value from public.read_project_keys(other_team, elsewhere)) is distinct from 'third'
    or (select value from public.read_project_keys(team, marker.id)) is distinct from 'new' then
    raise exception 'Deletion crossed project or team boundaries';
  end if;
end;
$$;
select 'Project deletion, Vault cleanup and stale sync checks passed' as result;
rollback;
