-- Agents write memories as they work (create_memory, update_memory), as the signed-in member, instead of a
-- background extractor writing them once a shared task is done. A memory is the author's own: no source task,
-- no opt-in. Rows the extractor already wrote stay, readable as before and editable by their author.
alter policy "Publish as yourself" on public.memories
  with check (
    created_by = (select auth.uid())
    and origin = 'manual'
    and source_task_id is null
    and project_id in (select p.id from public.projects p where p.removed_at is null)
  );

alter policy "Edit your own project memories" on public.memories
  using (
    created_by = (select auth.uid())
    and project_id in (select p.id from public.projects p where p.removed_at is null)
  )
  with check (
    created_by = (select auth.uid())
    and project_id in (select p.id from public.projects p where p.removed_at is null)
  );

-- Only the extractor's opt-in used it.
drop table public.memory_preferences;
