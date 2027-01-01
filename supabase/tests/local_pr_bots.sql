-- As the migration role on a scratch database, after migrations/20261226120000_local_pr_bots.sql (and 20261231120000_pr_bot_warned.sql). A project's PR bots that
-- run in the app: the team shares them, what they've learned (at most 100 each) and their reviews; one Mac claims a commit,
-- as itself, and only it changes or removes that review; the old runner never sees these bots. Rolls everything back.
begin;
do $$
declare
  author uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  team uuid := gen_random_uuid();
  other_team uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  other_project uuid := gen_random_uuid();
  bot uuid := gen_random_uuid();
  second uuid := gen_random_uuid();
  cloud uuid := gen_random_uuid(); -- one of the old runner's
  repo_name text := 'github.com/test/local-bots';
  sha text := repeat('a', 40);
  review uuid := gen_random_uuid();
  learned uuid;
  found_row record;
  col text;
  n int;
begin
  -- ---- privileges
  foreach col in array array['pr_bot_learnings', 'pr_bot_reviews'] loop
    if has_table_privilege('anon', 'public.' || col, 'select,insert,update,delete')
      or has_any_column_privilege('anon', 'public.' || col, 'select,insert,update') then raise exception 'Anon reaches %', col; end if;
    if not (select c.relrowsecurity from pg_class c where c.oid = ('public.' || col)::regclass) then raise exception 'No row security on %', col; end if;
    if not exists (select from pg_publication_tables t where t.pubname = 'supabase_realtime' and t.tablename = col) then raise exception '% isn''t live', col; end if;
    select count(*) into n from pg_trigger t where t.tgrelid = ('public.' || col)::regclass and t.tgname in ('meter_inserts', 'meter_updates');
    if n <> 2 then raise exception '% isn''t metered', col; end if;
  end loop;
  foreach col in array array['id', 'bot_id', 'project_id', 'org_id', 'reviewer', 'pr_number', 'pr_title', 'pr_url', 'head_sha', 'created_at'] loop
    if has_column_privilege('authenticated', 'public.pr_bot_reviews', col, 'update') then raise exception 'A review''s % can change', col; end if;
  end loop;
  foreach col in array array['id', 'bot_id', 'project_id', 'org_id', 'created_by', 'created_at', 'updated_at'] loop
    if has_column_privilege('authenticated', 'public.pr_bot_learnings', col, 'update') then raise exception 'A learning''s % can change', col; end if;
  end loop;
  if has_function_privilege('anon', 'public.pr_bot_comment_target(uuid,uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.pr_bot_comment_target(uuid,uuid)', 'execute')
    or not has_function_privilege('service_role', 'public.pr_bot_comment_target(uuid,uuid)', 'execute')
    or has_function_privilege('authenticated', 'public.pr_bots_for(text,bigint)', 'execute')
    or not has_function_privilege('service_role', 'public.pr_bots_for(text,bigint)', 'execute')
    or has_function_privilege('authenticated', 'void_private.cap_pr_bot_learnings()', 'execute')
  then raise exception 'Unsafe function privileges'; end if;

  insert into auth.users (id) values (author), (peer), (outsider);
  insert into public.orgs (id, name, created_by, sharing) values (team, 'Bot test', author, true), (other_team, 'Other team', outsider, true);
  insert into public.org_members (org_id, user_id, role) values (team, author, 'owner'), (team, peer, 'member'), (other_team, outsider, 'owner');
  insert into public.projects (id, org_id, repo, name, created_by) values (project, team, repo_name, 'Demo', author),
    (other_project, other_team, repo_name, 'Demo', outsider);
  update public.profiles set github_login = 'author', github_id = 20001 where id = author;
  insert into auth.identities (user_id, provider, provider_id, identity_data) values (author, 'github', '20001', '{"sub":"20001"}');
  set local role authenticated;

  -- ---- bots: two of one color, each with its trigger, and none with a bad one
  perform set_config('request.jwt.claim.sub', author::text, true);
  insert into public.pr_bots (id, project_id, org_id, name, color, trigger, model, effort, fast)
    values (bot, project, team, 'Demo', 'red', '{"on":"push"}', 'a-model', 'high', true), (second, project, team, 'Second', 'red', '{}', null, null, null);
  insert into public.pr_bots (id, project_id, org_id, name, color) values (cloud, project, team, 'Cloud', 'red');
  update public.pr_bots set trigger = '{"on":"open"}', model = null, effort = 'low', fast = false where id = bot;
  begin
    update public.pr_bots set trigger = '[]' where id = bot;
    raise exception 'A trigger that isn''t an object';
  exception when check_violation then null; end;
  begin
    update public.pr_bots set trigger = jsonb_build_object('on', repeat('x', 16384)) where id = bot;
    raise exception 'A trigger too long';
  exception when check_violation then null; end;

  -- ---- the old runner sees only its own
  reset role;
  select count(*), min(f.bot_id::text) into found_row from public.pr_bots_for(repo_name, 20001) f;
  if found_row.count <> 1 or found_row.min <> cloud::text then raise exception 'The old runner sees the app''s bots'; end if;
  set local role authenticated;

  -- ---- learnings: every member's to read, add, change and delete
  insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) values (bot, team, project, 'Tabs, not spaces.') returning id into learned;
  if not exists (select from public.pr_bot_learnings l where l.id = learned and l.created_by = author) then raise exception 'Bad author'; end if;
  foreach col in array array[E' \n\t ', repeat('x', 2001)] loop
    begin
      insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) values (bot, team, project, col);
      raise exception 'A learning of a bad length';
    exception when check_violation then null; end;
  end loop;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  update public.pr_bot_learnings set content = 'Spaces, not tabs.' where id = learned;
  if not found then raise exception 'A teammate can''t change a learning'; end if;
  begin
    update public.pr_bot_learnings set bot_id = second where id = learned;
    raise exception 'A learning moved to another bot';
  exception when insufficient_privilege then null; end;

  -- At most 100 a bot, one at a time or together. Another bot's don't count.
  insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) select bot, team, project, 'Learned ' || i from generate_series(1, 99) i;
  begin
    insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) values (bot, team, project, 'One too many');
    raise exception 'The 101st learning';
  exception when sqlstate 'PT409' then null; end;
  begin
    insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) select second, team, project, 'Learned ' || i from generate_series(1, 101) i;
    raise exception '101 learnings at once';
  exception when sqlstate 'PT409' then null; end;
  insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) values (second, team, project, 'Its own');
  delete from public.pr_bot_learnings where id = learned;
  if not found then raise exception 'A teammate can''t delete a learning'; end if;
  insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) values (bot, team, project, 'Room again') returning id into learned;

  -- ---- reviews: the first to add one has the commit, as themselves, for one of the app's bots
  perform set_config('request.jwt.claim.sub', author::text, true);
  insert into public.pr_bot_reviews (id, bot_id, project_id, org_id, pr_number, pr_title, pr_url, head_sha)
    values (review, bot, project, team, 7, 'Add a thing', 'https://github.com/test/local-bots/pull/7', sha);
  if not exists (select from public.pr_bot_reviews r where r.id = review and r.reviewer = author and r.status = 'running') then raise exception 'Bad claim'; end if;
  perform set_config('request.jwt.claim.sub', peer::text, true);
  if not exists (select from public.pr_bot_reviews r where r.id = review) then raise exception 'A teammate can''t read a review'; end if;
  begin
    insert into public.pr_bot_reviews (bot_id, project_id, org_id, pr_number, head_sha) values (bot, project, team, 7, sha);
    raise exception 'Two claims to one commit';
  exception when unique_violation then null; end;
  insert into public.pr_bot_reviews (bot_id, project_id, org_id, pr_number, head_sha) values (bot, project, team, 7, sha) on conflict do nothing;
  if found then raise exception 'A second claim went in'; end if;
  begin
    insert into public.pr_bot_reviews (bot_id, project_id, org_id, reviewer, pr_number, head_sha) values (bot, project, team, author, 7, repeat('b', 40));
    raise exception 'A claim as someone else';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.pr_bot_reviews (bot_id, project_id, org_id, pr_number, head_sha) values (cloud, project, team, 7, sha);
    raise exception 'A claim for the old runner''s bot';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.pr_bot_reviews (bot_id, project_id, org_id, pr_number, head_sha) values (bot, project, team, 7, upper(sha));
    raise exception 'A commit written another way';
  exception when check_violation then null; end;

  -- Only its reviewer's to change and remove, and only what comes of it.
  update public.pr_bot_reviews set status = 'passed' where id = review;
  if found then raise exception 'A teammate changed a review'; end if;
  delete from public.pr_bot_reviews where id = review;
  if found then raise exception 'A teammate removed a review'; end if;
  perform set_config('request.jwt.claim.sub', author::text, true);
  update public.pr_bot_reviews set status = 'failed', summary = 'One bug', comment = 'It breaks.', finished_at = now(), comment_id = 5,
    comment_url = 'https://github.com/test/local-bots/pull/7#issuecomment-5' where id = review;
  if not found then raise exception 'A reviewer can''t finish their review'; end if;
  begin
    update public.pr_bot_reviews set head_sha = repeat('c', 40) where id = review;
    raise exception 'A review moved to another commit';
  exception when insufficient_privilege then null; end;
  begin
    update public.pr_bot_reviews set comment = repeat('x', 60001) where id = review;
    raise exception 'A comment too long';
  exception when check_violation then null; end;
  begin
    update public.pr_bot_reviews set comment_url = 'javascript:alert(1)' where id = review;
    raise exception 'A link that isn''t one';
  exception when check_violation then null; end;
  -- A warning's a pass that says so (pr_bot_warned): its reviewer writes it with how the review came out; only a pass warns.
  update public.pr_bot_reviews set status = 'passed', warned = true where id = review;
  if not found then raise exception 'A reviewer can''t say their review warned'; end if;
  begin
    update public.pr_bot_reviews set status = 'failed' where id = review;
    raise exception 'A warning on a review that failed';
  exception when check_violation then null; end;
  update public.pr_bot_reviews set status = 'failed', warned = false where id = review;

  -- ---- what the site is told before it comments
  insert into public.pr_bot_reviews (bot_id, project_id, org_id, pr_number, head_sha) values (bot, project, team, 7, repeat('d', 40));
  reset role;
  select * into found_row from public.pr_bot_comment_target((select r.id from public.pr_bot_reviews r where r.head_sha = repeat('d', 40) and r.bot_id = bot), author);
  if not found_row.allowed or found_row.bot_id <> bot or found_row.repo <> repo_name or found_row.pr_number <> 7
    or found_row.comment_id is distinct from 5 or found_row.github_id is distinct from 20001 or found_row.github_login is distinct from 'author'
  then raise exception 'Bad target: %', found_row; end if;
  select * into found_row from public.pr_bot_comment_target(review, peer);
  if found_row.allowed or found_row.github_id is not null then raise exception 'A teammate can post someone''s review'; end if;
  delete from auth.identities where user_id = author;
  select * into found_row from public.pr_bot_comment_target(review, author);
  if found_row.github_id is not null then raise exception 'An unlinked GitHub account counts'; end if;

  -- ---- no one outside the team, even with a project of their own on the same repository
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  if exists (select from public.pr_bot_learnings) or exists (select from public.pr_bot_reviews) then raise exception 'Outside read'; end if;
  begin
    insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) values (bot, team, project, 'Outside');
    raise exception 'Outside learning';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) values (bot, other_team, other_project, 'Outside');
    raise exception 'A learning for another team''s bot';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.pr_bot_reviews (bot_id, project_id, org_id, pr_number, head_sha) values (bot, project, team, 7, repeat('e', 40));
    raise exception 'Outside claim';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.pr_bot_reviews (bot_id, project_id, org_id, pr_number, head_sha) values (bot, other_project, other_team, 7, repeat('e', 40));
    raise exception 'A claim for another team''s bot';
  exception when insufficient_privilege then null; end;
  update public.pr_bot_learnings set content = 'Outside' where id = learned;
  if found then raise exception 'Outside change'; end if;
  delete from public.pr_bot_learnings where id = learned;
  if found then raise exception 'Outside delete'; end if;

  -- ---- sharing off: nothing goes up, and one's own can still come down
  reset role;
  update public.orgs set sharing = false where id = team;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', author::text, true);
  begin
    insert into public.pr_bot_learnings (bot_id, org_id, project_id, content) values (second, team, project, 'While off');
    raise exception 'A learning while off';
  exception when insufficient_privilege then null; end;
  update public.pr_bot_learnings set content = 'While off' where id = learned;
  if found then raise exception 'A learning changed while off'; end if;
  begin
    insert into public.pr_bot_reviews (bot_id, project_id, org_id, pr_number, head_sha) values (second, project, team, 7, sha);
    raise exception 'A claim while off';
  exception when insufficient_privilege then null; end;
  update public.pr_bot_reviews set status = 'passed' where id = review;
  if found then raise exception 'A review changed while off'; end if;
  reset role;
  update public.orgs set sharing = true where id = team;
  set local role authenticated;

  -- ---- run again: one's own row goes, and the commit can be claimed anew
  delete from public.pr_bot_reviews where id = review;
  if not found then raise exception 'A reviewer can''t remove their review'; end if;
  insert into public.pr_bot_reviews (id, bot_id, project_id, org_id, reviewer, pr_number, head_sha) values (review, bot, project, team, author, 7, sha);

  -- ---- someone who left the team, and a project off its list
  reset role;
  update public.projects set removed_at = now() where id = project;
  if exists (select from public.pr_bot_comment_target(review, author)) then raise exception 'A removed project''s review can be posted'; end if;
  set local role authenticated;
  if exists (select from public.pr_bot_learnings) then raise exception 'A removed project''s learnings show'; end if;
  begin
    insert into public.pr_bot_reviews (bot_id, project_id, org_id, pr_number, head_sha) values (second, project, team, 7, sha);
    raise exception 'A claim on a removed project';
  exception when insufficient_privilege then null; end;
  reset role;
  update public.projects set removed_at = null where id = project;
  delete from public.org_members where org_id = team and user_id = author;
  if (select t.allowed from public.pr_bot_comment_target(review, author) t) then raise exception 'Someone who left can post'; end if;
  set local role authenticated;
  if exists (select from public.pr_bot_reviews) then raise exception 'Someone who left can read'; end if;
  delete from public.pr_bot_reviews where id = review;
  if found then raise exception 'Someone who left can remove a review'; end if;

  -- ---- a bot takes all it has with it
  reset role;
  delete from public.pr_bots where id in (bot, second);
  if exists (select from public.pr_bot_learnings) or exists (select from public.pr_bot_reviews) then raise exception 'A bot left something'; end if;
end;
$$;
select 'local_pr_bots: all checks passed' as result;
rollback;
