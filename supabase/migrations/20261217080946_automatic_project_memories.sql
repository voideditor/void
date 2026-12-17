-- Only opted-in extraction from the author's shared task can add or revise a note.
-- Keep previously stored rows intact. Neither origin nor task can be changed by a client.
revoke update (origin) on public.memories from authenticated;

alter policy "Publish as yourself" on public.memories
  with check (
    created_by = (select auth.uid())
    and origin = 'automatic'
    and project_id in (select p.id from public.projects p where p.removed_at is null)
    and project_id in (select pref.project_id from public.memory_preferences pref)
    and exists (
      select 1 from public.tasks t where t.id = memories.source_task_id and t.deleted_at is null
        and t.project_id = memories.project_id and t.creator_id = memories.created_by
    )
  );

alter policy "Edit your own project memories" on public.memories
  using (
    created_by = (select auth.uid()) and origin = 'automatic'
    and project_id in (select p.id from public.projects p where p.removed_at is null)
    and project_id in (select pref.project_id from public.memory_preferences pref)
    and exists (
      select 1 from public.tasks t where t.id = memories.source_task_id and t.deleted_at is null
        and t.project_id = memories.project_id and t.creator_id = memories.created_by
    )
  )
  with check (created_by = (select auth.uid()) and origin = 'automatic');
