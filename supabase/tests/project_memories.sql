-- Run as the migration role on a database with two users. All fixtures roll back.
begin;
do $$
declare
  users uuid[] := array(select id from auth.users limit 2);
  team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  task uuid := gen_random_uuid();
begin
  if cardinality(users) < 2 then raise exception 'Two accounts required'; end if;
  perform set_config('test.author',users[1]::text,true);
  perform set_config('test.peer',users[2]::text,true);
  perform set_config('test.team',team::text,true);
  perform set_config('test.project',project::text,true);
  perform set_config('test.task',task::text,true);
  insert into public.orgs (id,name,created_by,sharing) values (team,'Memory test',users[1],true);
  insert into public.org_members (org_id,user_id,role) values (team,users[1],'owner'),(team,users[2],'member');
  insert into public.projects (id,org_id,name,repo,created_by) values (project,team,'Demo','github.com/test/demo',users[1]);
  insert into public.tasks (id,org_id,project_id,creator_id,title,status) values (task,team,project,users[1],'Demo','done');
end;
$$;
set local role authenticated;
do $$
declare
  author uuid := current_setting('test.author')::uuid;
  peer uuid := current_setting('test.peer')::uuid;
  team uuid := current_setting('test.team')::uuid;
  project uuid := current_setting('test.project')::uuid;
  task uuid := current_setting('test.task')::uuid;
  note uuid;
  rev int;
begin
  perform set_config('request.jwt.claim.sub',author::text,true);
  begin
    insert into public.memories (org_id,project_id,name,content,origin,source_task_id) values (team,project,'Extract','Before opt-in','automatic',task);
    raise exception 'Bypassed opt-in';
  exception when insufficient_privilege then null; end;
  insert into public.memory_preferences (org_id,project_id,user_id) values (team,project,author);
  begin
    insert into public.memories (org_id,project_id,name,content) values (team,project,'Manual','Rejected');
    raise exception 'Manual memory accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.memories (org_id,project_id,name,content,created_by,origin,source_task_id)
      values (team,project,'Forged','Spoof',peer,'automatic',task);
    raise exception 'Impersonation accepted';
  exception when insufficient_privilege then null; end;
  insert into public.memories (org_id,project_id,name,content,origin,source_task_id)
    values (team,project,'Extract','After opt-in','automatic',task) returning id into note;
  if not exists(select 1 from public.memories where id=note and created_by=author) then raise exception 'Bad author'; end if;
  insert into public.memories (org_id,project_id,name,content,origin,source_task_id)
    values (team,project,'Other','Independent topic','automatic',task);
  begin
    insert into public.memories (org_id,project_id,name,content,origin,source_task_id)
      values (team,project,'EXTRACT','Duplicate','automatic',task);
    raise exception 'Duplicate topic accepted';
  exception when unique_violation then null; end;
  update public.memories set content='Two' where id=note and version=1 returning version into rev;
  if rev is distinct from 2 then raise exception 'Version missing'; end if;
  if not exists(select 1 from public.memories where source_task_id=task and name='Other' and content='Independent topic' and version=1)
    then raise exception 'Sibling memory changed'; end if;
  update public.memories set content='Stale' where id=note and version=1;
  if found then raise exception 'Stale update accepted'; end if;
  perform set_config('request.jwt.claim.sub',peer::text,true);
  if (select count(*) from public.memories where source_task_id=task) <> 2 then raise exception 'Missing peer read'; end if;
  if exists(select 1 from public.memory_preferences where project_id=project) then raise exception 'Preferences exposed'; end if;
  update public.memories set content='Wrong user' where id=note;
  if found then raise exception 'Peer edit'; end if;
  delete from public.memories where id=note;
  if found then raise exception 'Peer delete'; end if;
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  if exists(select 1 from public.memories where project_id=project) then raise exception 'Outside read'; end if;
  perform set_config('request.jwt.claim.sub',author::text,true);
  delete from public.memory_preferences where project_id=project;
  update public.memories set content='Too late' where id=note;
  if found then raise exception 'Bypassed opt-out'; end if;
  delete from public.tasks where id=task;
  -- Verify deletion independently of the read policy hiding notes from unshared tasks.
  reset role;
  if exists(select 1 from public.memories where source_task_id=task) then raise exception 'Unshared notes remain'; end if;
end;
$$;
select 'Memory policies and revisions passed' as result;
rollback;
