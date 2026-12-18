-- One task can teach several topics. Keep memories_by_name unique per author and
-- project, and keep the source indexed for the cascade when a task is unshared.
set local lock_timeout = '5s';
create index memories_by_task on public.memories (source_task_id);
alter table public.memories drop constraint memories_source_task_id_key;
