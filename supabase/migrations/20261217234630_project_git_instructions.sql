-- A team's defaults live on its project. A user's picks live on their private profile, keyed by project UUID.
-- Projects already follow team membership and Realtime. Profiles are readable only by their owner.
alter table public.projects add column git_project_settings jsonb not null default '{}';
alter table public.profiles add column git_project_settings jsonb not null default '{}';

-- Keep the existing writable columns. A table-wide write grant would let clients bypass the RPC.
revoke insert, update on public.projects, public.profiles from public, anon, authenticated;
grant insert (org_id, name, repo), update (name, removed_at) on public.projects to authenticated;
grant update (analytics_enabled, display_name) on public.profiles to authenticated;
grant select (git_project_settings) on public.projects, public.profiles to authenticated;

-- Each patch changes just the supplied keys. Null restores inheritance. An empty branch picks the repository default.
create function public.set_project_git_instruction(p_project_id uuid, p_scope text, p_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  project_key text := p_project_id::text;
  k text;
  v jsonb;
  branch text;
begin
  if p_scope is null or p_scope not in ('shared', 'personal') or jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'Invalid GitHub instruction patch.' using errcode = '22023';
  end if;

  -- Hold the membership and active project through the write, even if the team changes concurrently.
  perform 1 from public.projects p join public.org_members m on m.org_id = p.org_id
    where p.id = p_project_id and p.removed_at is null and m.user_id = me
      and (p_scope = 'personal' or m.role = 'owner')
    for share of m for no key update of p;
  if not found then
    raise exception 'You cannot change those GitHub instructions.' using errcode = '42501';
  end if;

  for k, v in select * from jsonb_each(p_patch) loop
    case
      when k in ('commits', 'prs') and jsonb_typeof(v) in ('boolean', 'null') then continue;
      when k in ('push', 'create', 'merge') and v in ('"ask"', '"allow"', 'null') then continue;
      when k = 'mode' and p_scope = 'personal' and v in ('"personal"', '"shared"', 'null') then continue;
      when k = 'mergeInto' and jsonb_typeof(v) in ('string', 'null') then
        branch := v #>> '{}';
        if branch is null or branch = '' or (
          octet_length(branch) <= 1024 and branch not in ('HEAD', '@')
          and branch !~ '^[/-]|/$|//|(^|/)\.|[.]$|\.lock(/|$)|\.\.|@\{'
          and branch !~ '[[:cntrl:] ~^:?*\\\[]'
        ) then continue; end if;
      else null;
    end case;
    raise exception 'Invalid GitHub instruction.' using errcode = '22023';
  end loop;

  if p_scope = 'shared' then
    update public.projects set git_project_settings = jsonb_strip_nulls(git_project_settings || p_patch)
      where id = p_project_id;
  else
    -- Keep even an empty project entry so an old local configuration cannot reappear.
    insert into public.profiles as profile (id, git_project_settings)
      values (me, jsonb_build_object(project_key, jsonb_strip_nulls(p_patch)))
      on conflict (id) do update set git_project_settings = jsonb_set(
        profile.git_project_settings, array[project_key],
        jsonb_strip_nulls(coalesce(profile.git_project_settings -> project_key, '{}') || p_patch)
      );
  end if;
end;
$$;

revoke execute on function public.set_project_git_instruction(uuid, text, jsonb) from public, anon;
grant execute on function public.set_project_git_instruction(uuid, text, jsonb) to authenticated;
