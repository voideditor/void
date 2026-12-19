-- Shared values belong to the team's project, including any project made
-- inactive by an older client. Drop the membership cascade and its index
-- without changing any Vault references, versions or project deletion rules.
set local lock_timeout = '5s';
alter table void_access.project_keys drop column owner_id;
create index project_keys_team on void_access.project_keys (org_id, project_id);

-- Older clients compare owner_id with the signed-in account to enable the
-- edit and revoke controls. Every current member now has those permissions.
create or replace function void_access.list_project_keys(p_org uuid)
returns table(project_id uuid, name text, owner_id uuid, version uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not void_access.is_org_member(p_org) then raise sqlstate '42501' using message = 'This team is unavailable.'; end if;
  return query
    select k.project_id, k.name, auth.uid(), k.version from void_access.project_keys k where k.org_id = p_org;
end;
$$;

-- The acting member is still charged for the write. Project and membership
-- locks, validation, version checks and atomic rotation are unchanged.
create or replace function void_access.save_project_key(p_org uuid, p_project uuid, p_name text, p_value text, p_version uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  existing void_access.project_keys;
begin
  perform void_access.lock_key_project(p_org, p_project, true);
  if p_name is null or length(p_name) > 128 or
     p_name collate "C" !~ '^([A-Z][A-Z0-9_]*_)?(KEY|TOKEN|SECRET|PASSWORD|APIKEY|CREDENTIALS)$' then
    raise sqlstate '22023' using message = 'Invalid credential name.';
  end if;
  if p_value is null or octet_length(p_value) > 16384 or p_value !~ '[^[:space:]]' then
    raise sqlstate '22023' using message = 'Enter a nonempty value of up to 16 KiB.';
  end if;
  select k.* into existing from void_access.project_keys k where k.project_id = p_project and k.name = p_name;
  if found then
    if existing.version is distinct from p_version then raise sqlstate '23505' using message = 'This key already exists or changed.'; end if;
  elsif p_version is not null then
    raise sqlstate '23505' using message = 'This key was removed.';
  elsif (select count(*) from void_access.project_keys where project_id = p_project) >= 100 then
    raise sqlstate '22023' using message = 'A project can have up to 100 shared keys.';
  end if;
  perform void_access.charge(me, 'per-minute write', 'minute', 1, octet_length(p_value), 2000, 67108864);
  perform void_access.charge(me, 'hourly write', 'hour', 1, octet_length(p_value), 12000, 536870912);
  -- Only opaque ids link Vault rows to project metadata. Never echo Vault errors.
  begin
    if p_version is null then
      insert into void_access.project_keys (org_id, project_id, name, vault_id)
        values (p_org, p_project, p_name, vault.create_secret(p_value));
    else
      update void_access.project_keys set version = gen_random_uuid(), vault_id = vault.create_secret(p_value)
        where vault_id = existing.vault_id;
    end if;
  exception when others then
    raise exception 'Could not save the shared key.';
  end;
end;
$$;

-- Any member may revoke a value, including on an inactive project. Reads
-- and writes still require the active project through lock_key_project.
create or replace function void_access.remove_project_key(p_org uuid, p_project uuid, p_name text, p_version uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.org_members m where m.org_id = p_org and m.user_id = auth.uid() for key share;
  if not found then raise sqlstate '42501' using message = 'This team is unavailable.'; end if;
  perform 1 from public.projects p where p.id = p_project and p.org_id = p_org for no key update;
  if not found then raise sqlstate '42501' using message = 'This project is unavailable.'; end if;
  delete from void_access.project_keys k
    where k.org_id = p_org and k.project_id = p_project and k.name = p_name and k.version = p_version;
  if not found then raise sqlstate '23505' using message = 'This key changed or was removed.'; end if;
end;
$$;
