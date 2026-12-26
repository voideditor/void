-- The desktop no longer reads or writes per-project GitHub instructions.
-- Leave project membership, existing column grants and local branch choices alone.
-- 20261226010100_void_private.sql drops all but the column too, for a database this hasn't run in yet.
set local lock_timeout = '5s';
drop function if exists public.set_project_git_instruction(uuid, jsonb);
drop function if exists void_git_private.set_project_git_instruction(uuid, jsonb);
drop schema if exists void_git_private;
alter table public.projects drop column git_project_settings;
