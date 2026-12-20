-- The desktop no longer reads or writes per-project GitHub instructions.
-- Leave project membership, existing column grants and local branch choices alone.
set local lock_timeout = '5s';
drop function public.set_project_git_instruction(uuid, jsonb);
drop function void_git_private.set_project_git_instruction(uuid, jsonb);
drop schema void_git_private;
alter table public.projects drop column git_project_settings;
