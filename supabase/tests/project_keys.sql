-- As the migration role on a scratch database with Vault installed.
begin;
do $$
declare
  author uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  team uuid := gen_random_uuid();
  other_team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  sibling uuid := gen_random_uuid();
  elsewhere uuid := gen_random_uuid();
  initial uuid;
  rotated uuid;
  secret_id uuid;
  secret_ids uuid[];
  bad text;
  entry record;
begin
  insert into auth.users(id) values (author), (peer), (outsider);
  insert into public.orgs(id, name, created_by, sharing) values
    (team, 'Project keys', peer, true), (other_team, 'Elsewhere', author, true);
  insert into public.org_members(org_id, user_id, role) values
    (team, author, 'member'), (team, peer, 'owner'), (other_team, author, 'owner'), (other_team, outsider, 'member');
  insert into public.projects(id, org_id, name, repo, created_by) values
    (project, team, 'Demo', 'github.com/test/demo', author),
    (sibling, team, 'Second', 'github.com/test/second', peer),
    (elsewhere, other_team, 'Demo', 'github.com/test/demo', author);

  if has_table_privilege('authenticated', 'void_private.project_keys', 'SELECT,INSERT,UPDATE,DELETE')
     or has_schema_privilege('authenticated', 'vault', 'USAGE')
     or has_schema_privilege('anon', 'vault', 'USAGE')
     or has_function_privilege('authenticated', 'void_private.lock_key_project(uuid,uuid,boolean)', 'EXECUTE')
     or exists (select from pg_proc f where f.pronamespace in ('void_private'::regnamespace, 'public'::regnamespace)
       and f.proname in ('list_project_keys','read_project_keys','save_project_key','remove_project_key')
       and (has_function_privilege('anon',f.oid,'EXECUTE') or (f.pronamespace = 'public'::regnamespace and f.prosecdef)))
    then raise exception 'Unexpected direct access to project credentials'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', author::text, true);
  foreach bad in array array['PATH', 'NODE_OPTIONS', 'LD_PRELOAD', 'lower_api_key', 'BAD-KEY', '_TOKEN', '1_TOKEN',
      'KEY=value', E'KEY\n', repeat('A', 125) || '_KEY', null] loop
    begin
      perform public.save_project_key(team, project, bad, 'fixture only', null);
      raise exception 'Invalid name accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  foreach bad in array array['', E' \t\n', repeat('x', 16385), null] loop
    begin
      perform public.save_project_key(team, project, 'API_KEY', bad, null);
      raise exception 'Invalid value accepted';
    exception when invalid_parameter_value then null; end;
  end loop;

  perform public.save_project_key(team, project, 'API_KEY', 'fixture one', null);
  perform public.save_project_key(team, sibling, 'API_KEY', 'sibling fixture', null);
  if (select count(*) from public.list_project_keys(team)) <> 2 then raise exception 'Keys with the same name collided'; end if;
  if exists (select from public.list_project_keys(other_team)) then raise exception 'Same repository leaked across teams'; end if;
  select * into strict entry from public.list_project_keys(team) where project_id = project;
  if entry.owner_id <> author or entry.name <> 'API_KEY' or entry.version is null
     or to_jsonb(entry) - array['name','project_id','owner_id','version'] <> '{}'::jsonb then
    raise exception 'List must return metadata only';
  end if;
  initial := entry.version;
  begin
    perform public.save_project_key(team, project, 'API_KEY', 'duplicate', null);
    raise exception 'Duplicate insert succeeded';
  exception when unique_violation then null; end;
  begin
    perform public.save_project_key(other_team, project, 'API_KEY', 'cross-team', initial);
    raise exception 'Team/project mismatch accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.read_project_keys(team, elsewhere);
    raise exception 'Cross-team read accepted';
  exception when insufficient_privilege then null; end;

  -- The old client uses owner_id to decide if it can edit. Both members
  -- should see an editable key with the same version.
  perform set_config('request.jwt.claim.sub', peer::text, true);
  select * into strict entry from public.list_project_keys(team) where project_id = project;
  if entry.owner_id is distinct from peer or entry.version <> initial then raise exception 'Legacy client cannot edit'; end if;
  select * into strict entry from public.read_project_keys(team, project);
  if entry.name <> 'API_KEY' or entry.value <> 'fixture one' or entry.version <> initial then raise exception 'Peer read failed'; end if;

  perform set_config('request.jwt.claim.sub', outsider::text, true);
  begin
    perform public.remove_team_project(team, sibling);
    raise exception 'Outsider could remove project';
  exception when insufficient_privilege then null; end;
  begin
    perform public.list_project_keys(team);
    raise exception 'Outsider could list keys';
  exception when insufficient_privilege then null; end;
  begin
    perform public.read_project_keys(team, project);
    raise exception 'Outsider could read keys';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_project_key(team, project, 'EXTRA_TOKEN', 'wrong user', null);
    raise exception 'Outsider could add a key';
  exception when insufficient_privilege then null; end;

  begin
    perform public.remove_project_key(team, project, 'API_KEY', initial);
    raise exception 'Outsider could revoke a key';
  exception when insufficient_privilege then null; end;

  -- A second user rotates the key. The original writer must refresh the
  -- version before making another change.
  perform set_config('request.jwt.claim.sub', peer::text, true);
  reset role;
  select vault_id into strict secret_id from void_private.project_keys where project_id = project;
  set local role authenticated;
  perform public.save_project_key(team, project, 'API_KEY', 'fixture two', initial);
  perform set_config('request.jwt.claim.sub', author::text, true);
  select * into strict entry from public.read_project_keys(team, project);
  rotated := entry.version;
  if rotated = initial or entry.value <> 'fixture two' then raise exception 'Rotation failed'; end if;
  begin
    perform public.save_project_key(team, project, 'API_KEY', 'stale', initial);
    raise exception 'Stale edit succeeded';
  exception when unique_violation then null; end;
  begin
    perform public.remove_project_key(team, project, 'API_KEY', initial);
    raise exception 'Stale removal succeeded';
  exception when unique_violation then null; end;
  reset role;
  if exists (select from vault.secrets where id = secret_id) then raise exception 'Rotation retained old secret'; end if;
  select vault_id into strict secret_id from void_private.project_keys where project_id = project;
  if not exists (select from vault.secrets where id = secret_id and secret <> 'fixture two') then raise exception 'Missing encrypted Vault record'; end if;
  set local role authenticated;
  perform public.remove_project_key(team, project, 'API_KEY', rotated);
  begin
    perform public.save_project_key(team, project, 'API_KEY', 'stale', rotated);
    raise exception 'Stale update recreated the key';
  exception when unique_violation then null; end;
  reset role;
  if exists (select from vault.secrets where id = secret_id) then raise exception 'Removed key still in Vault'; end if;

  select vault_id into strict secret_id from void_private.project_keys where project_id = sibling;
  set local role authenticated;
  -- Inactive keys from legacy clients can be revoked by any member, even
  -- after the person who shared them is removed from the team.
  begin
    perform public.remove_team_project(other_team, sibling);
    raise exception 'Mismatched project and team removed';
  exception when insufficient_privilege then null; end;
  perform public.save_project_key(team, sibling, 'REVOKE_TOKEN', 'short lived', null);
  perform public.save_project_key(team, project, 'NEW_CREDENTIALS', 'kept', null);
  perform public.save_project_key(other_team, elsewhere, 'API_KEY', 'other fixture', null);
  perform public.remove_team_project(team, sibling);
  perform set_config('request.jwt.claim.sub', peer::text, true);
  perform public.remove_member(team, author);
  select * into strict entry from public.list_project_keys(team) where project_id = sibling and name = 'REVOKE_TOKEN';
  perform public.remove_project_key(team, sibling, entry.name, entry.version);
  select * into strict entry from public.list_project_keys(team) where project_id = sibling;
  if entry.name <> 'API_KEY' then raise exception 'Revocation while removed failed'; end if;
  begin
    perform public.read_project_keys(team, sibling);
    raise exception 'Read from removed project succeeded';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_project_key(team, sibling, 'EXTRA_TOKEN', 'inactive', null);
    raise exception 'Write to removed project succeeded';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', author::text, true);
  begin
    perform public.remove_project_key(team, sibling, entry.name, entry.version);
    raise exception 'Former member revoked a key';
  exception when insufficient_privilege then null; end;
  begin
    perform public.read_project_keys(team, project);
    raise exception 'Former member read a key';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  if (select value from public.read_project_keys(team, project)) is distinct from 'kept'
    then raise exception 'Removing a member lost an active key'; end if;
  update public.projects set removed_at = null where id = sibling;
  if not exists (select from public.read_project_keys(team, sibling) k where k.version = entry.version and k.value = 'sibling fixture')
    then raise exception 'Re-adding did not restore the original key'; end if;

  -- Removing an account, including the original team owner, leaves project
  -- values with the surviving team. A voluntary departure does the same.
  reset role;
  if not exists (select from vault.secrets where id = secret_id) then raise exception 'Soft removal lost secret'; end if;
  delete from auth.users where id = author;
  insert into public.org_members (org_id, user_id, role) values (team, outsider, 'member');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  if (select value from public.read_project_keys(other_team, elsewhere)) is distinct from 'other fixture'
    then raise exception 'Deleting the creator account lost the key'; end if;
  select version into strict initial from public.read_project_keys(team, project);
  perform public.save_project_key(team, project, 'NEW_CREDENTIALS', 'member rotation', initial);
  perform public.save_project_key(team, project, 'LEAVE_TOKEN', 'still here', null);
  perform public.leave_org(team);
  begin
    perform public.save_project_key(team, project, 'EXTRA_TOKEN', 'out of team', null);
    raise exception 'Departed member changed keys';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  if (select count(*) from public.read_project_keys(team, project) where value in ('still here', 'member rotation')) <> 2
    then raise exception 'Voluntary departure lost keys'; end if;

  -- Deleting a team still cascades through every project to Vault.
  reset role;
  if exists (select from pg_attribute where attrelid = 'void_private.project_keys'::regclass and attname = 'owner_id' and not attisdropped)
    then raise exception 'Keys still use personal ownership'; end if;
  select array_agg(vault_id) into secret_ids from void_private.project_keys where org_id = team;
  if cardinality(secret_ids) is distinct from 3 then raise exception 'Missing keys before team deletion'; end if;
  set local role authenticated;
  perform public.delete_org(team);
  reset role;
  if exists (select from vault.secrets where id = any(secret_ids)) then raise exception 'Deleted team retained a secret'; end if;
end;
$$;
select 'Project key access, rotation and Vault cleanup passed' as result;
rollback;
