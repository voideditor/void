-- Projects per team: a team's projects are one list its members share (docs/design.md, The sidebar). Any of them adds one (as
-- before), renames it, or takes it off the list (removed_at: its tasks and PR bots kept, for if it's added again, a bot not
-- run meanwhile); the app follows the list live.
alter table public.projects add column removed_at timestamptz;

create policy "Projects: their org's, to rename or take off" on public.projects for update to authenticated
  using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));
grant update (name, removed_at) on public.projects to authenticated;

alter publication supabase_realtime add table public.projects;

-- For the runner: as before, but a project taken off its team's list has no bots run.
create or replace function public.pr_bots_for(repo text, author_github_id bigint)
returns table (bot_id uuid, project_id uuid, name text, color text, charged_to uuid, readers text[])
language sql stable security definer set search_path = '' as $$
  select distinct on (b.id) b.id, b.project_id, b.name, b.color, a.id,
    array[(select c.github_login from public.profiles c where c.id = p.created_by), (select e.github_login from public.profiles e where e.id = b.updated_by)]
  from public.profiles a
  join public.org_members m on m.user_id = a.id
  join public.projects p on p.org_id = m.org_id and p.repo = pr_bots_for.repo and p.removed_at is null
  join public.pr_bots b on b.project_id = p.id and b.enabled
  where a.github_id = author_github_id
  order by b.id, a.created_at;
$$;
