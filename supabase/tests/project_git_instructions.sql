-- Run as the migration role with two accounts. All fixtures roll back.
begin;
do $$
declare
  users uuid[] := array(select id from auth.users limit 2);
  owner_id uuid := users[1];
  member_id uuid := users[2];
  team uuid := gen_random_uuid();
  other_team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  other_project uuid := gen_random_uuid();
  expected jsonb := '{"commits":true,"commit":"allow","prs":false,"push":"ask","merge":"allow"}';
  bad jsonb;
begin
  if cardinality(users) <> 2 then raise exception 'Two accounts required'; end if;
  insert into public.orgs (id, name, created_by) values (team, 'Shared', owner_id), (other_team, 'Other', owner_id);
  insert into public.org_members (org_id, user_id, role)
    values (team, owner_id, 'owner'), (team, member_id, 'member'), (other_team, owner_id, 'owner');
  insert into public.projects (id, org_id, name, repo, created_by)
    values (project, team, 'Demo', 'github.com/test/demo', member_id),
           (other_project, other_team, 'Demo', 'github.com/test/demo', owner_id);

  -- Only the project holds instructions. No client can keep using the scoped RPC.
  if exists (select 1 from pg_attribute where attrelid = 'public.profiles'::regclass
    and attname = 'git_project_settings' and not attisdropped) then
    raise exception 'Private GitHub settings column still exists';
  end if;
  if to_regprocedure('public.set_project_git_instruction(uuid,text,jsonb)') is not null
    or to_regprocedure('void_git_private.set_project_git_instruction(uuid,text,jsonb)') is not null then
    raise exception 'Old GitHub instruction overload still exists';
  end if;
  if exists (select 1 from public.projects where git_project_settings ?| array['mode', 'mergeInto']) then
    raise exception 'Stale GitHub instruction keys remain on a project';
  end if;

  if has_function_privilege('anon', 'public.set_project_git_instruction(uuid,jsonb)', 'execute')
    or not has_function_privilege('authenticated', 'public.set_project_git_instruction(uuid,jsonb)', 'execute') then
    raise exception 'Unexpected access to the GitHub instruction RPC';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.set_project_git_instruction(uuid,jsonb)'::regprocedure)
    or not (select prosecdef from pg_proc where oid = 'void_git_private.set_project_git_instruction(uuid,jsonb)'::regprocedure) then
    raise exception 'Only the private implementation may use elevated privileges';
  end if;
  if has_schema_privilege('anon', 'void_git_private', 'usage')
    or has_schema_privilege('authenticated', 'void_git_private', 'create')
    or has_function_privilege('anon', 'void_git_private.set_project_git_instruction(uuid,jsonb)', 'execute') then
    raise exception 'Unexpected access to private GitHub instruction implementation';
  end if;
  if has_column_privilege('authenticated', 'public.projects', 'git_project_settings', 'insert,update')
    or not has_column_privilege('authenticated', 'public.projects', 'git_project_settings', 'select')
    or has_column_privilege('anon', 'public.projects', 'git_project_settings', 'select,insert,update') then
    raise exception 'Unexpected grants on project GitHub instructions';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.set_project_git_instruction(p_project_id => project, p_patch => '{"commits":true,"commit":"ask","prs":false,"push":"ask","create":"allow"}');
  perform public.set_project_git_instruction(project, '{"commit":"allow","merge":"allow","create":null}');
  if (select git_project_settings from public.projects where id = project) is distinct from expected then
    raise exception 'Owner patches lost values or failed to clear a key';
  end if;
  if (select git_project_settings from public.projects where id = other_project) is distinct from '{}'::jsonb then
    raise exception 'Owner patch affected the same repository in another team';
  end if;

  foreach bad in array array[null, 'null', '[]', '{"unknown":null}', '{"commits":"false"}', '{"prs":1}',
    '{"commit":true}', '{"commit":"yes"}', '{"push":"yes"}', '{"create":false}', '{"merge":["allow"]}', '{"mode":"personal"}', '{"mode":"shared"}',
    '{"mode":null}', '{"mergeInto":"release/v1.2"}', '{"mergeInto":""}', '{"mergeInto":null}',
    '{"push":"allow","mergeInto":"main"}']::jsonb[] loop
    begin
      perform public.set_project_git_instruction(project, bad);
      raise exception 'Invalid patch accepted: %', bad;
    exception when invalid_parameter_value then null; end;
  end loop;

  -- Even the person who added the repository needs the owner role to edit its instructions.
  perform set_config('request.jwt.claim.sub', member_id::text, true);
  if (select git_project_settings from public.projects where id = project) is distinct from expected then
    raise exception 'Member cannot read the shared settings';
  end if;
  if exists (select 1 from public.projects where id = other_project) then
    raise exception 'Another team’s project was exposed';
  end if;
  begin
    perform public.set_project_git_instruction(project, '{"commits":false}');
    raise exception 'Member changed shared settings';
  exception when insufficient_privilege then null; end;
  begin
    perform void_git_private.set_project_git_instruction(project, '{"push":"allow"}');
    raise exception 'Member bypassed owner check through the private implementation';
  exception when insufficient_privilege then null; end;
  begin
    perform public.set_project_git_instruction(other_project, '{"merge":"allow"}');
    raise exception 'Non-member changed settings';
  exception when insufficient_privilege then null; end;
  begin
    update public.projects set git_project_settings = '{"merge":"allow"}' where id = project;
    raise exception 'Member bypassed owner check with a direct update';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.projects (org_id, name, repo, git_project_settings)
      values (team, 'Bypass', 'github.com/test/bypass', '{"push":"allow"}');
    raise exception 'Member bypassed owner check with a direct insert';
  exception when insufficient_privilege then null; end;

  update public.projects set removed_at = now() where id = project;
  if not found then raise exception 'Could not remove the project'; end if;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  begin
    perform public.set_project_git_instruction(project, '{"prs":true}');
    raise exception 'Owner changed a removed project';
  exception when insufficient_privilege then null; end;
  update public.projects set removed_at = null where id = project;
  if (select git_project_settings from public.projects where id = project) is distinct from expected then
    raise exception 'Settings changed during removal or restoration';
  end if;
  perform public.set_project_git_instruction(project, '{"commits":null,"commit":null,"prs":null,"push":null,"merge":null}');
  if (select git_project_settings from public.projects where id = project) is distinct from '{}'::jsonb then
    raise exception 'Owner could not clear the remaining settings';
  end if;
end;
$$;
select 'Project GitHub instruction checks passed' as result;
rollback;
