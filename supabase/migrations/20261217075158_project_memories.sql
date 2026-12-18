-- One shared collection per team project, with a private opt-in per member.
-- A preference row means enabled. Leaving the team removes the preference.
create table public.memory_preferences (
  project_id uuid not null,
  org_id uuid not null,
  user_id uuid not null default auth.uid(),
  primary key (project_id, user_id),
  foreign key (project_id, org_id) references public.projects(id, org_id) on delete cascade,
  foreign key (org_id, user_id) references public.org_members(org_id, user_id) on delete cascade
);
create index memory_preferences_member on public.memory_preferences (org_id, user_id);
create index memory_preferences_project on public.memory_preferences (project_id, org_id);

alter table public.memory_preferences enable row level security;
revoke all on public.memory_preferences from public, anon, authenticated;
grant select, insert, delete on public.memory_preferences to authenticated;
create policy "My automatic memory preferences" on public.memory_preferences
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and project_id in (
    select p.id from public.projects p where p.removed_at is null
  ));

create table public.memories (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  project_id uuid not null,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120 and name = btrim(name)
                            and name !~ '[[:cntrl:]]' and name ~ '[^[:space:]]'),
  content text not null check (char_length(content) between 1 and 8000 and content ~ '[^[:space:]]'),
  origin text not null default 'manual' check (origin in ('manual', 'automatic')),
  -- Unsharing a task removes its derived note too. A manual edit protects it from
  -- subsequent automatic edits but preserves its dependency on the shared source.
  source_task_id uuid unique references public.tasks(id) on delete cascade,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (project_id, org_id) references public.projects(id, org_id) on delete cascade,
  check (origin <> 'automatic' or source_task_id is not null)
);
create unique index memories_by_name on public.memories (project_id, created_by, lower(name));
create index memories_by_project on public.memories (project_id, org_id, id);
create index memories_by_author on public.memories (created_by);

create function public.bump_memory_version() returns trigger language plpgsql
  security invoker set search_path = '' as $$
begin
  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function public.bump_memory_version() from public, anon, authenticated;
create trigger memories_version before update on public.memories
  for each row execute function public.bump_memory_version();

alter table public.memories enable row level security;
revoke all on public.memories from public, anon, authenticated;
grant select, delete on public.memories to authenticated;
grant insert (project_id, org_id, created_by, name, content, origin, source_task_id)
  on public.memories to authenticated;
grant update (name, content, origin) on public.memories to authenticated;

-- projects already enforces membership. Require the project to still be on the team's list.
create policy "Read the team's active project memories" on public.memories
  for select to authenticated using (
    project_id in (select p.id from public.projects p where p.removed_at is null)
    and (source_task_id is null or exists (
      select 1 from public.tasks t where t.id = memories.source_task_id and t.deleted_at is null
        and t.project_id = memories.project_id and t.creator_id = memories.created_by
    ))
  );
create policy "Publish as yourself" on public.memories
  for insert to authenticated with check (
    created_by = (select auth.uid())
    and project_id in (select p.id from public.projects p where p.removed_at is null)
    and (
      (origin = 'manual' and source_task_id is null)
      or (origin = 'automatic' and project_id in (select project_id from public.memory_preferences)
        and exists (
          select 1 from public.tasks t where t.id = memories.source_task_id and t.deleted_at is null
            and t.project_id = memories.project_id and t.creator_id = memories.created_by
        ))
    )
  );
create policy "Edit your own project memories" on public.memories
  for update to authenticated
  using (created_by = (select auth.uid())
    and project_id in (select p.id from public.projects p where p.removed_at is null))
  with check (created_by = (select auth.uid())
    and project_id in (select p.id from public.projects p where p.removed_at is null)
    and (origin = 'manual' or project_id in (select project_id from public.memory_preferences)));
create policy "Delete your own project memories" on public.memories
  for delete to authenticated using (created_by = (select auth.uid())
    and project_id in (select p.id from public.projects p where p.removed_at is null));

alter publication supabase_realtime add table public.memories;
