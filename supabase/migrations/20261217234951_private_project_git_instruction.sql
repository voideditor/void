-- Keep the privileged implementation out of the schemas exposed by the Data API.
create schema void_git_private;
revoke all on schema void_git_private from public, anon, authenticated, service_role;
grant usage on schema void_git_private to authenticated;

alter function public.set_project_git_instruction(uuid, text, jsonb) set schema void_git_private;
revoke execute on function void_git_private.set_project_git_instruction(uuid, text, jsonb) from public, anon, service_role;
grant execute on function void_git_private.set_project_git_instruction(uuid, text, jsonb) to authenticated;

-- Preserve the desktop RPC. The private function still checks the caller, project and team role.
create function public.set_project_git_instruction(p_project_id uuid, p_scope text, p_patch jsonb)
returns void language sql security invoker set search_path = '' as $$
  select void_git_private.set_project_git_instruction(p_project_id, p_scope, p_patch);
$$;
revoke execute on function public.set_project_git_instruction(uuid, text, jsonb) from public, anon, service_role;
grant execute on function public.set_project_git_instruction(uuid, text, jsonb) to authenticated;
