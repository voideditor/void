-- Local, disposable database only. All fixtures, including mock identity
-- links, roll back. The database must contain two test accounts.
begin;
do $$
declare
  author uuid := (select id from auth.users order by id limit 1);
  editor uuid := (select id from auth.users order by id offset 1 limit 1);
  team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  bot uuid := gen_random_uuid();
  reviewer uuid;
  repo_name text := 'github.com/test/review';
  accepted int;
begin
  if editor is null then raise exception 'Two test accounts required'; end if;
  if exists (select from void_private.pr_review_budget) then raise exception 'Use a fresh scratch database'; end if;
  if has_function_privilege('anon','public.reserve_pr_review_call(uuid)','execute')
    or has_function_privilege('authenticated','public.reserve_pr_review_call(uuid)','execute')
    or has_function_privilege('authenticated','public.pr_bots_for(text,bigint)','execute')
    or not has_function_privilege('service_role','public.reserve_pr_review_call(uuid)','execute')
    or has_table_privilege('authenticated','void_private.pr_review_budget','select,insert,update,delete')
  then raise exception 'Unsafe reviewer privileges'; end if;
  insert into public.orgs (id,name,created_by,sharing) values (team,'Review test',author,true);
  insert into public.org_members (org_id,user_id,role) values (team,author,'owner'),(team,editor,'member');
  insert into public.projects (id,org_id,name,repo,created_by) values (project,team,'Demo',repo_name,author);
  insert into public.pr_bots (id,project_id,org_id,name,color,updated_by) values (bot,project,team,'Demo','red',editor);
  update public.profiles set github_login='author', github_id=10001 where id=author;
  update public.profiles set github_login='editor', github_id=10002 where id=editor;
  if exists(select from public.pr_bots_for(repo_name,10001)) then raise exception 'Unlinked accounts matched'; end if;
  insert into auth.identities (user_id,provider,provider_id,identity_data)
    values (author,'github','10001','{"sub":"10001"}'),(editor,'github','10002','{"sub":"10002"}');
  if not exists(select from public.pr_bots_for(repo_name,10001) where reader_ids=array[10001,10002]::bigint[]) then
    raise exception 'Eligible accounts missing';
  end if;
  delete from public.org_members where org_id=team and user_id=editor;
  if exists(select from public.pr_bots_for(repo_name,10001)) then raise exception 'Removed editor matched'; end if;
  insert into public.org_members (org_id,user_id,role) values (team,editor,'member');

  insert into public.pr_bot_runs (bot_id,project_id,charged_to,repo,pr_number,head_sha)
    select bot,project,author,repo_name,1,'commit-'||n from generate_series(1,18) n;
  get diagnostics accepted = row_count;
  if accepted <> 16 then raise exception 'PR cap failed'; end if;
  delete from public.pr_bots where id=bot;
  insert into public.pr_bots (id,project_id,org_id,name,color,updated_by) values (bot,project,team,'Demo','red',editor);
  insert into public.pr_bot_runs (bot_id,project_id,charged_to,repo,pr_number,head_sha)
    values (bot,project,author,repo_name,1,'retry');
  if found then raise exception 'Deleting a bot reset its quota'; end if;
  insert into public.pr_bot_runs (bot_id,project_id,charged_to,repo,pr_number,head_sha)
    select bot,project,author,repo_name,n,'commit-'||n from generate_series(2,30) n;
  get diagnostics accepted = row_count;
  if accepted <> 24 then raise exception 'Author cap failed'; end if;
  select id into reviewer from public.pr_bot_runs where bot_id=bot order by id limit 1;
  if public.reserve_pr_review_call(reviewer) then raise exception 'Unclaimed run authorized'; end if;
  update public.pr_bot_runs set status='running' where id=reviewer;
  if not public.reserve_pr_review_call(reviewer) then raise exception 'First turn missing'; end if;
  if not public.reserve_pr_review_call(reviewer) then raise exception 'Second turn missing'; end if;
  if public.reserve_pr_review_call(reviewer) then raise exception 'Extra turn authorized'; end if;

  insert into public.pr_bot_runs (bot_id,project_id,charged_to,repo,pr_number,head_sha)
    values (bot,project,editor,repo_name,21,'other-author');
  if found then raise exception 'Global daily queue cap failed'; end if;

  -- 20 runs, two calls each. The next worker must be declined.
  select id into reviewer from public.pr_bot_runs where bot_id=bot and status='queued' order by id limit 1;
  update public.pr_bot_runs set status='running' where id=reviewer;
  update void_private.pr_review_budget set first_call=now(), second_call=now()
    where run_id in (select run_id from void_private.pr_review_budget where run_id<>reviewer and first_call is null limit 19);
  if public.reserve_pr_review_call(reviewer) then raise exception 'Daily call cap failed'; end if;
  update void_private.pr_review_budget set queued_at=now()-interval '25 hours', first_call=now()-interval '25 hours',
    second_call=now()-interval '25 hours' where second_call is not null;
  insert into void_private.pr_review_budget (run_id,project_id,pr_number,queued_at,first_call,second_call)
    select gen_random_uuid(),project,n,now()-interval '48 hours',now()-interval '48 hours',now()-interval '48 hours' from generate_series(1,80) n;
  if public.reserve_pr_review_call(reviewer) then raise exception '31-day call cap failed'; end if;
  insert into void_private.pr_review_budget (run_id,project_id,pr_number,queued_at)
    select gen_random_uuid(),project,n,now()-interval '72 hours' from generate_series(1,80) n;
  insert into public.pr_bot_runs (bot_id,project_id,charged_to,repo,pr_number,head_sha)
    values (bot,project,editor,repo_name,21,'other-author');
  if found then raise exception 'Global 31-day queue cap failed'; end if;
  update void_private.pr_review_budget set queued_at=now()-interval '32 days', first_call=now()-interval '32 days',
    second_call=now()-interval '32 days' where second_call is not null;
  if not public.reserve_pr_review_call(reviewer) then raise exception 'Expired call reservations still counted'; end if;
  insert into public.pr_bot_runs (bot_id,project_id,charged_to,repo,pr_number,head_sha)
    values (bot,project,editor,repo_name,21,'other-author');
  if not found then raise exception 'Expired queue reservations still counted'; end if;
end;
$$;
select 'Reviewer limits and permissions passed' as result;
rollback;
