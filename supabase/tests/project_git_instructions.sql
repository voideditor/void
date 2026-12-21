-- No project or account can retain a policy, including via an older client.
do $$
begin
  if exists (select from pg_attribute
      where attrelid in ('public.profiles'::regclass, 'public.projects'::regclass)
        and attname = 'git_project_settings' and not attisdropped)
    or to_regnamespace('void_git_private') is not null
    or to_regprocedure('public.set_project_git_instruction(uuid,text,jsonb)') is not null
    or to_regprocedure('public.set_project_git_instruction(uuid,jsonb)') is not null then
    raise exception 'Obsolete GitHub instructions still exist';
  end if;
  if not has_column_privilege('authenticated', 'public.projects', 'name', 'update')
    or has_column_privilege('authenticated', 'public.projects', 'org_id', 'update') then
    raise exception 'Unexpected project update grants';
  end if;
end;
$$;
