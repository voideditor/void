-- A project's skills (apps/desktop docs/design.md, Skills): how to do something in it (review its UI, say),
-- which every agent of the project gets. One shared list per team project, synced like its memories, but
-- every member reads, adds, changes and deletes them (a memory is only its author's to change).
set local lock_timeout = '5s';

create table public.skills (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  project_id uuid not null,
  -- Its name as Claude Code has a skill's: lowercase letters and digits, hyphens between.
  name text not null check (char_length(name) between 1 and 64 and name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- When to use it, on one line.
  description text not null default '' check (char_length(description) <= 1024 and description !~ '[[:cntrl:]]'),
  content text not null default '' check (char_length(content) <= 20000),
  -- Kept when a member's account goes: the skill is the team's.
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  updated_by uuid default auth.uid() references auth.users(id) on delete set null,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, org_id) references public.projects(id, org_id) on delete cascade
);
create unique index skills_by_name on public.skills (project_id, name);
create index skills_by_project on public.skills (project_id, org_id, id);
create index skills_by_creator on public.skills (created_by);
create index skills_by_updater on public.skills (updated_by);

-- Each change counted (clients compare versions so a teammate's change is never overwritten unseen), and
-- stamped with who made it and when.
create function public.stamp_skill() returns trigger language plpgsql
  security invoker set search_path = '' as $$
begin
  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  new.updated_by := (select auth.uid());
  return new;
end;
$$;
revoke all on function public.stamp_skill() from public, anon, authenticated;
create trigger skills_version before update on public.skills
  for each row execute function public.stamp_skill();

alter table public.skills enable row level security;
revoke all on public.skills from public, anon, authenticated;
grant select, delete on public.skills to authenticated;
grant insert (project_id, org_id, name, description, content) on public.skills to authenticated;
grant update (name, description, content) on public.skills to authenticated;
create policy "Read the team's active project skills" on public.skills
  for select to authenticated using (
    project_id in (select p.id from public.projects p where p.removed_at is null)
  );
create policy "Add skills to the team's projects" on public.skills
  for insert to authenticated with check (
    created_by = (select auth.uid())
    and project_id in (select p.id from public.projects p where p.removed_at is null)
  );
create policy "Change the team's project skills" on public.skills
  for update to authenticated
  using (project_id in (select p.id from public.projects p where p.removed_at is null))
  with check (project_id in (select p.id from public.projects p where p.removed_at is null));
create policy "Delete the team's project skills" on public.skills
  for delete to authenticated using (
    project_id in (select p.id from public.projects p where p.removed_at is null)
  );

-- Metered as the team's other shared rows are (database_guardrails).
create trigger meter_inserts after insert on public.skills referencing new table as changed_rows
  for each statement execute function void_access.meter_changes();
create trigger meter_updates after update on public.skills referencing old table as previous_rows
  new table as changed_rows for each statement execute function void_access.meter_changes();

alter publication supabase_realtime add table public.skills;
