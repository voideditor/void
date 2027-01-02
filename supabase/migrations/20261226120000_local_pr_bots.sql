-- PR bots that run in the app: a review runs on the Mac of whoever's session made the pull request, on their own AI
-- account, and the site then comments on the pull request (apps/site/app/api/pr-bot-comment). A project's bots, what each
-- has learned and its reviews are the team's.
set local lock_timeout = '2s';

-- ---- bots
-- A bot with a trigger is the app's, and one without is the old cloud runner's, which the app leaves alone.
alter table public.pr_bots
  add column trigger jsonb constraint pr_bots_trigger_check
    check (jsonb_typeof(trigger) = 'object' and octet_length(trigger::text) <= 16384),
  -- What it runs on. Null: as the app decides.
  add column model text constraint pr_bots_model_check check (char_length(model) between 1 and 200),
  add column effort text constraint pr_bots_effort_check check (char_length(effort) between 1 and 40),
  add column fast boolean;
grant insert (trigger, model, effort, fast), update (trigger, model, effort, fast) on public.pr_bots to authenticated;

-- A project can have more bots than there are colors.
alter table public.pr_bots drop constraint pr_bots_project_id_color_key;

-- As 20261221120000_team_sharing.sql, for the old runner's own bots alone: it must never review with one of the app's.
create or replace function public.pr_bots_for(repo text, author_github_id bigint)
returns table (bot_id uuid, project_id uuid, name text, color text, charged_to uuid, readers text[], reader_ids bigint[])
language sql stable security definer set search_path = '' as $$
  select b.id, b.project_id, b.name, b.color, a.id,
    array[c.github_login, e.github_login], array[c.github_id, e.github_id]
  from public.profiles a
  join auth.identities ai on ai.user_id = a.id and ai.provider = 'github' and ai.provider_id = a.github_id::text
  join public.org_members m on m.user_id = a.id
  join public.projects p on p.org_id = m.org_id and p.repo = pr_bots_for.repo and p.removed_at is null
  join public.orgs o on o.id = p.org_id and o.sharing
  join public.pr_bots b on b.project_id = p.id and b.enabled and b.trigger is null
  join public.org_members cm on cm.org_id = p.org_id and cm.user_id = p.created_by
  join public.org_members em on em.org_id = p.org_id and em.user_id = b.updated_by
  join public.profiles c on c.id = cm.user_id
  join public.profiles e on e.id = em.user_id
  join auth.identities ci on ci.user_id = c.id and ci.provider = 'github' and ci.provider_id = c.github_id::text
  join auth.identities ei on ei.user_id = e.id and ei.provider = 'github' and ei.provider_id = e.github_id::text
  where a.github_id = author_github_id
  order by b.id
  limit 64;
$$;
revoke execute on function public.pr_bots_for(text, bigint) from public, anon, authenticated;
grant execute on function public.pr_bots_for(text, bigint) to service_role;

-- ---- what a bot has learned: its own memories, apart from the team's. Every member reads, adds, changes and deletes them.
create table public.pr_bot_learnings (
  id uuid primary key default gen_random_uuid(),
  bot_id uuid not null,
  org_id uuid not null,
  project_id uuid not null,
  content text not null check (char_length(btrim(content, E' \t\r\n')) between 1 and 2000 and octet_length(content) <= 8192),
  -- Kept when a member's account goes: what a bot learned is the team's.
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Together, these keep its bot, project and team one another's.
  foreign key (bot_id, project_id) references public.pr_bots (id, project_id) on delete cascade,
  foreign key (project_id, org_id) references public.projects (id, org_id) on delete cascade
);
create index pr_bot_learnings_by_bot on public.pr_bot_learnings (bot_id, project_id);
create index pr_bot_learnings_by_project on public.pr_bot_learnings (project_id, org_id);
create index pr_bot_learnings_by_creator on public.pr_bot_learnings (created_by);

-- At most 100 a bot, as each goes into its every review. Checked once they're in, with the bot locked, so two members
-- adding at once can't pass it together. It reads past row security, to count them all.
create function void_private.cap_pr_bot_learnings() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.pr_bots b where b.id in (select a.bot_id from added a) order by b.id for no key update;
  if exists (
    select from public.pr_bot_learnings l where l.bot_id in (select a.bot_id from added a) group by l.bot_id having count(*) > 100
  ) then
    raise sqlstate 'PT409' using message = 'This bot has 100 learnings, the most it can have. Delete one first.';
  end if;
  return null;
end;
$$;
revoke all on function void_private.cap_pr_bot_learnings() from public, anon, authenticated, service_role;
create trigger cap_learnings after insert on public.pr_bot_learnings referencing new table as added
  for each statement execute function void_private.cap_pr_bot_learnings();
create trigger pr_bot_learnings_updated_at before update on public.pr_bot_learnings
  for each row execute function public.touch_updated_at();

alter table public.pr_bot_learnings enable row level security;
revoke all on public.pr_bot_learnings from public, anon, authenticated;
grant select, delete on public.pr_bot_learnings to authenticated;
grant insert (id, bot_id, org_id, project_id, content), update (content) on public.pr_bot_learnings to authenticated;
grant select, insert, update, delete on public.pr_bot_learnings to service_role;
create policy "PR bot learnings: their active projects', to read" on public.pr_bot_learnings
  for select to authenticated using (project_id in (select p.id from public.projects p where p.removed_at is null));
create policy "PR bot learnings: their active projects', to add" on public.pr_bot_learnings
  for insert to authenticated with check (
    created_by = (select auth.uid()) and project_id in (select p.id from public.projects p where p.removed_at is null)
  );
create policy "PR bot learnings: their active projects', to change" on public.pr_bot_learnings
  for update to authenticated using (project_id in (select p.id from public.projects p where p.removed_at is null))
  with check (project_id in (select p.id from public.projects p where p.removed_at is null));
create policy "PR bot learnings: their active projects', to remove" on public.pr_bot_learnings
  for delete to authenticated using (project_id in (select p.id from public.projects p where p.removed_at is null));
create policy "PR bot learnings: only while the team shares, to add" on public.pr_bot_learnings
  as restrictive for insert to authenticated with check (void_private.team_shares(org_id));
create policy "PR bot learnings: only while the team shares, to change" on public.pr_bot_learnings
  as restrictive for update to authenticated using (void_private.team_shares(org_id)) with check (void_private.team_shares(org_id));

-- ---- a bot's review of one commit of a pull request, run on a member's Mac. No code or diff is kept.
create table public.pr_bot_reviews (
  id uuid primary key default gen_random_uuid(),
  bot_id uuid not null,
  project_id uuid not null,
  org_id uuid not null,
  -- Whose Mac runs it, and whose GitHub access lets it comment.
  reviewer uuid not null default auth.uid() references auth.users (id) on delete cascade,
  pr_number int not null check (pr_number > 0),
  pr_title text check (char_length(pr_title) <= 1000),
  -- https alone, as teammates' apps link to it.
  pr_url text check (char_length(pr_url) <= 2048 and pr_url ~ '^https://'),
  -- In full and lowercase, so a commit is only ever written one way.
  head_sha text not null check (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  status text not null default 'running' check (status in ('running', 'passed', 'failed', 'canceled', 'none')),
  summary text check (char_length(summary) <= 4000), -- the verdict in a line
  comment text check (char_length(comment) <= 60000), -- what to post, in Markdown: GitHub takes 65,536 characters
  comment_id bigint check (comment_id > 0), -- the bot's comment on the pull request, on GitHub
  comment_url text check (char_length(comment_url) <= 2048 and comment_url ~ '^https://'),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  -- Adding the row is how a Mac claims the commit, so no two review it. Running it again deletes one's own row first.
  unique (bot_id, head_sha),
  foreign key (bot_id, project_id) references public.pr_bots (id, project_id) on delete cascade,
  foreign key (project_id, org_id) references public.projects (id, org_id) on delete cascade
);
create index pr_bot_reviews_by_bot on public.pr_bot_reviews (bot_id, project_id, pr_number);
create index pr_bot_reviews_by_project on public.pr_bot_reviews (project_id, org_id, pr_number);
create index pr_bot_reviews_by_reviewer on public.pr_bot_reviews (reviewer);

alter table public.pr_bot_reviews enable row level security;
revoke all on public.pr_bot_reviews from public, anon, authenticated;
grant select, delete on public.pr_bot_reviews to authenticated;
grant insert (id, bot_id, project_id, org_id, reviewer, pr_number, pr_title, pr_url, head_sha, status),
  update (status, summary, comment, comment_id, comment_url, finished_at) on public.pr_bot_reviews to authenticated;
grant select, insert, update, delete on public.pr_bot_reviews to service_role;
create policy "PR bot reviews: their team's, to read" on public.pr_bot_reviews
  for select to authenticated using (void_private.is_org_member(org_id));
create policy "PR bot reviews: as themselves, to add" on public.pr_bot_reviews
  for insert to authenticated with check (
    reviewer = (select auth.uid()) and void_private.is_org_member(org_id)
    and project_id in (select p.id from public.projects p where p.removed_at is null)
    and exists (select from public.pr_bots b where b.id = pr_bot_reviews.bot_id and b.org_id = pr_bot_reviews.org_id
      and b.trigger is not null)
  );
create policy "PR bot reviews: their own, to change" on public.pr_bot_reviews
  for update to authenticated using (reviewer = (select auth.uid()) and void_private.is_org_member(org_id))
  with check (reviewer = (select auth.uid()) and void_private.is_org_member(org_id));
create policy "PR bot reviews: their own, to remove" on public.pr_bot_reviews
  for delete to authenticated using (reviewer = (select auth.uid()) and void_private.is_org_member(org_id));
create policy "PR bot reviews: only while the team shares, to add" on public.pr_bot_reviews
  as restrictive for insert to authenticated with check (void_private.team_shares(org_id));
create policy "PR bot reviews: only while the team shares, to change" on public.pr_bot_reviews
  as restrictive for update to authenticated using (void_private.team_shares(org_id)) with check (void_private.team_shares(org_id));

-- For the site (the service role), before it comments: the review, whether it's this person's and they're still in the team,
-- their GitHub account if it's verified as pr_bots_for has it, and the last comment the bot is said to have on the pull
-- request. None for a review that isn't there, or whose project was taken off the team's list.
create function public.pr_bot_comment_target(p_review uuid, p_user uuid)
returns table (allowed boolean, bot_id uuid, repo text, pr_number int, status text, comment text, comment_id bigint,
  github_login text, github_id bigint)
language sql stable security definer set search_path = '' as $$
  select r.reviewer = p_user and exists (select from public.org_members m where m.org_id = r.org_id and m.user_id = p_user),
    r.bot_id, p.repo, r.pr_number, r.status, r.comment,
    (select c.comment_id from public.pr_bot_reviews c
      where c.bot_id = r.bot_id and c.pr_number = r.pr_number and c.comment_id is not null
      order by c.id = r.id desc, c.created_at desc limit 1),
    g.github_login, g.github_id
  from public.pr_bot_reviews r
  join public.projects p on p.id = r.project_id and p.removed_at is null
  left join lateral (
    select a.github_login, a.github_id from public.profiles a
    join auth.identities i on i.user_id = a.id and i.provider = 'github' and i.provider_id = a.github_id::text
    where a.id = p_user limit 1
  ) g on true
  where r.id = p_review;
$$;
revoke all on function public.pr_bot_comment_target(uuid, uuid) from public, anon, authenticated;
grant execute on function public.pr_bot_comment_target(uuid, uuid) to service_role;

-- ---- both: metered as the team's other shared rows are (database_guardrails), and live
do $$
declare
  target text;
begin
  foreach target in array array['pr_bot_learnings', 'pr_bot_reviews'] loop
    execute format('create trigger meter_inserts after insert on public.%I referencing new table as changed_rows
      for each statement execute function void_private.meter_changes()', target);
    execute format('create trigger meter_updates after update on public.%I referencing old table as previous_rows
      new table as changed_rows for each statement execute function void_private.meter_changes()', target);
  end loop;
end;
$$;
alter publication supabase_realtime add table public.pr_bot_learnings, public.pr_bot_reviews;

notify pgrst, 'reload schema';
