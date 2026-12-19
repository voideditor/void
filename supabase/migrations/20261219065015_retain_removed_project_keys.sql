-- Taking a project off a team's list is reversible. Keep its Vault entries with
-- the existing project id, just like its tasks. Hard deletion still cascades.
set local lock_timeout = '5s';
drop trigger forget_project_keys on public.projects;
drop function void_access.forget_project_keys();

-- The app uses this operation so an older database that still deletes keys
-- cannot silently carry out a removal. The team's existing member RLS applies.
create function public.remove_team_project(p_org uuid, p_project uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  update public.projects set removed_at = now()
    where org_id = p_org and id = p_project and removed_at is null;
  if not found then raise sqlstate '42501' using message = 'This project is unavailable.'; end if;
end;
$$;
revoke all on function public.remove_team_project(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function public.remove_team_project(uuid,uuid) to authenticated;

-- A removed project's keys are dormant. Only their author can see their names
-- and revoke them in Settings. Reads and writes still require an active project.
create or replace function void_access.list_project_keys(p_org uuid)
returns table(project_id uuid, name text, owner_id uuid, version uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not void_access.is_org_member(p_org) then raise sqlstate '42501' using message = 'This team is unavailable.'; end if;
  return query
    select k.project_id, k.name, k.owner_id, k.version
    from void_access.project_keys k join public.projects p on p.id = k.project_id and p.org_id = k.org_id
    where k.org_id = p_org and (p.removed_at is null or k.owner_id = auth.uid());
end;
$$;

create or replace function void_access.remove_project_key(p_org uuid, p_project uuid, p_name text, p_version uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.org_members m where m.org_id = p_org and m.user_id = auth.uid() for key share;
  if not found then raise sqlstate '42501' using message = 'This team is unavailable.'; end if;
  perform 1 from public.projects p where p.id = p_project and p.org_id = p_org for no key update;
  if not found then raise sqlstate '42501' using message = 'This project is unavailable.'; end if;
  delete from void_access.project_keys k
    where k.org_id = p_org and k.project_id = p_project and k.name = p_name and k.version = p_version and k.owner_id = auth.uid();
  if not found then
    if exists (select from public.projects p join void_access.project_keys k on p.id = k.project_id
      where p.id = p_project and p.removed_at is null and k.name = p_name and k.owner_id <> auth.uid()) then
      raise sqlstate '42501' using message = 'Only the owner can remove this key.';
    end if;
    raise sqlstate '23505' using message = 'This key changed or was removed.';
  end if;
end;
$$;
