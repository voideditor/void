-- Keep the existing off switch. When enabled, Commit has its own approval policy, independent of Push.
alter table public.projects drop constraint project_git_permissions_only,
  add constraint project_git_permissions_only check (
    jsonb_typeof(git_project_settings) = 'object'
    and git_project_settings - array['commits', 'commit', 'push', 'prs', 'create', 'merge'] = '{}'::jsonb
  );

create or replace function void_git_private.set_project_git_instruction(p_project_id uuid, p_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  k text;
  v jsonb;
begin
  if jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'Invalid GitHub instruction patch.' using errcode = '22023';
  end if;

  perform 1 from public.projects p join public.org_members m on m.org_id = p.org_id
    where p.id = p_project_id and p.removed_at is null and m.user_id = me and m.role = 'owner'
    for share of m for no key update of p;
  if not found then
    raise exception 'Only team owners can change shared GitHub instructions.' using errcode = '42501';
  end if;

  for k, v in select * from jsonb_each(p_patch) loop
    if k in ('commits', 'prs') and jsonb_typeof(v) in ('boolean', 'null') then continue; end if;
    if k in ('commit', 'push', 'create', 'merge') and v in ('"ask"', '"allow"', 'null') then continue; end if;
    raise exception 'Invalid GitHub instruction.' using errcode = '22023';
  end loop;

  update public.projects set git_project_settings = jsonb_strip_nulls(git_project_settings || p_patch)
    where id = p_project_id;
end;
$$;
