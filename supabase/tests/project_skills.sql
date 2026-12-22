-- Run as the migration role on a database with two users, after migrations/20261220010000_project_skills.sql.
-- A team project's skills: every member reads, adds, changes and deletes them; none as someone else; names a skill's,
-- one each per project; each change from its version, stamped with who made it; no one outside the team sees them.
-- All fixtures roll back.
begin;
do $$
declare
  users uuid[] := array(select id from auth.users limit 2);
  team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
begin
  if cardinality(users) < 2 then raise exception 'Two accounts required'; end if;
  perform set_config('test.author',users[1]::text,true);
  perform set_config('test.peer',users[2]::text,true);
  perform set_config('test.team',team::text,true);
  perform set_config('test.project',project::text,true);
  insert into public.orgs (id,name,created_by,sharing) values (team,'Skill test',users[1],true);
  insert into public.org_members (org_id,user_id,role) values (team,users[1],'owner'),(team,users[2],'member');
  insert into public.projects (id,org_id,name,repo,created_by) values (project,team,'Demo','github.com/test/demo',users[1]);
end;
$$;
set local role authenticated;
do $$
declare
  author uuid := current_setting('test.author')::uuid;
  peer uuid := current_setting('test.peer')::uuid;
  team uuid := current_setting('test.team')::uuid;
  project uuid := current_setting('test.project')::uuid;
  skill uuid;
  rev int;
  who uuid;
begin
  perform set_config('request.jwt.claim.sub',author::text,true);
  insert into public.skills (org_id,project_id,name,description,content)
    values (team,project,'ui-review','Reviewing a change to the UI','Look at every screen.') returning id into skill;
  if not exists(select 1 from public.skills where id=skill and created_by=author and updated_by=author and version=1) then raise exception 'Bad author'; end if;
  begin
    insert into public.skills (org_id,project_id,name,content,created_by) values (team,project,'forged','Spoof',peer);
    raise exception 'Impersonation accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.skills (org_id,project_id,name,content) values (team,project,'UI Review','Not a skill''s name');
    raise exception 'Bad name accepted';
  exception when check_violation then null; end;
  begin
    insert into public.skills (org_id,project_id,name,content) values (team,project,'ui-review','Duplicate');
    raise exception 'Duplicate name accepted';
  exception when unique_violation then null; end;
  update public.skills set content='Every screen, both themes.' where id=skill and version=1 returning version into rev;
  if rev is distinct from 2 then raise exception 'Version missing'; end if;
  update public.skills set content='Stale' where id=skill and version=1;
  if found then raise exception 'Stale update accepted'; end if;
  begin
    update public.skills set version=99 where id=skill;
    raise exception 'Version forged';
  exception when insufficient_privilege then null; end;

  -- A teammate: reads it, changes it (stamped as theirs), and may delete it.
  perform set_config('request.jwt.claim.sub',peer::text,true);
  if not exists(select 1 from public.skills where id=skill) then raise exception 'Missing peer read'; end if;
  update public.skills set description='Reviewing UI changes' where id=skill and version=2 returning version, updated_by into rev, who;
  if rev is distinct from 3 or who is distinct from peer then raise exception 'Peer change not stamped'; end if;

  -- No one outside the team: nothing to read, change or delete.
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  if exists(select 1 from public.skills where project_id=project) then raise exception 'Outside read'; end if;
  update public.skills set content='Outside' where id=skill;
  if found then raise exception 'Outside edit'; end if;
  delete from public.skills where id=skill;
  if found then raise exception 'Outside delete'; end if;

  perform set_config('request.jwt.claim.sub',peer::text,true);
  delete from public.skills where id=skill;
  if not found then raise exception 'Peer delete refused'; end if;
end;
$$;
rollback;
