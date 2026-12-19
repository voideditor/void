-- Opt-in project environment keys. Nothing in the project or task feed contains
-- a value, its Vault id, or even the name of a shared credential.
set local lock_timeout = '5s';
create schema if not exists vault;
create extension if not exists supabase_vault with schema vault;
revoke usage on schema vault from public, anon, authenticated;

create table void_access.project_keys (
  org_id uuid not null,
  project_id uuid not null,
  name text collate "C" not null,
  owner_id uuid not null,
  version uuid not null default gen_random_uuid(),
  vault_id uuid not null unique,
  primary key (project_id, name),
  foreign key (project_id, org_id) references public.projects(id, org_id) on delete cascade,
  foreign key (org_id, owner_id) references public.org_members(org_id, user_id) on delete cascade
);
create index project_keys_owner on void_access.project_keys (org_id, owner_id);
alter table void_access.project_keys enable row level security;
revoke all on void_access.project_keys from public, anon, authenticated, service_role;

-- A rotation installs a new Vault row. Retire the original in the same transaction,
-- including FK cascades when the author leaves or the project or team is deleted.
create function void_access.forget_project_key() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where id = old.vault_id;
  return null;
end;
$$;
revoke all on function void_access.forget_project_key() from public, anon, authenticated, service_role;
create trigger forget_project_key after delete or update of vault_id on void_access.project_keys
  for each row execute function void_access.forget_project_key();

-- A project added back to the sidebar reuses its id. Its keys must not reappear.
create function void_access.forget_project_keys() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from void_access.project_keys where project_id = old.id;
  return null;
end;
$$;
revoke all on function void_access.forget_project_keys() from public, anon, authenticated, service_role;
create trigger forget_project_keys after update of removed_at on public.projects
  for each row when (old.removed_at is null and new.removed_at is not null)
  execute function void_access.forget_project_keys();

-- Hold membership and the active project through the Vault operation. Writers
-- serialize per project so checks on versions, names and key counts stay valid.
create function void_access.lock_key_project(p_org uuid, p_project uuid, writing boolean) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from public.org_members m where m.org_id = p_org and m.user_id = auth.uid() for key share;
  if not found then raise sqlstate '42501' using message = 'This team is unavailable.'; end if;
  if writing then
    perform 1 from public.projects p where p.id = p_project and p.org_id = p_org and p.removed_at is null for no key update;
  else
    perform 1 from public.projects p where p.id = p_project and p.org_id = p_org and p.removed_at is null for share;
  end if;
  if not found then raise sqlstate '42501' using message = 'This project is unavailable.'; end if;
end;
$$;
revoke all on function void_access.lock_key_project(uuid, uuid, boolean) from public, anon, authenticated, service_role;

create function void_access.list_project_keys(p_org uuid)
returns table(project_id uuid, name text, owner_id uuid, version uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not void_access.is_org_member(p_org) then raise sqlstate '42501' using message = 'This team is unavailable.'; end if;
  return query
    select k.project_id, k.name, k.owner_id, k.version
    from void_access.project_keys k join public.projects p on p.id = k.project_id and p.org_id = k.org_id
    where k.org_id = p_org and p.removed_at is null;
end;
$$;

create function void_access.read_project_keys(p_org uuid, p_project uuid)
returns table(name text, value text, version uuid)
language plpgsql security definer set search_path = '' as $$
begin
  perform void_access.lock_key_project(p_org, p_project, false);
  begin
    return query
      select k.name, v.decrypted_secret, k.version
      from void_access.project_keys k join vault.decrypted_secrets v on v.id = k.vault_id
      where k.org_id = p_org and k.project_id = p_project order by k.name;
  exception when others then
    raise exception 'Could not read the shared keys.';
  end;
end;
$$;

create function void_access.save_project_key(p_org uuid, p_project uuid, p_name text, p_value text, p_version uuid)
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
    if existing.owner_id <> me then raise sqlstate '42501' using message = 'Only the owner can change this key.'; end if;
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
      insert into void_access.project_keys (org_id, project_id, name, owner_id, vault_id)
        values (p_org, p_project, p_name, me, vault.create_secret(p_value));
    else
      update void_access.project_keys set version = gen_random_uuid(), vault_id = vault.create_secret(p_value)
        where vault_id = existing.vault_id;
    end if;
  exception when others then
    raise exception 'Could not save the shared key.';
  end;
end;
$$;

create function void_access.remove_project_key(p_org uuid, p_project uuid, p_name text, p_version uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform void_access.lock_key_project(p_org, p_project, true);
  delete from void_access.project_keys k
    where k.project_id = p_project and k.name = p_name and k.version = p_version and k.owner_id = auth.uid();
  if not found then
    if exists (select from void_access.project_keys k where k.project_id = p_project and k.name = p_name and k.owner_id <> auth.uid()) then
      raise sqlstate '42501' using message = 'Only the owner can remove this key.';
    end if;
    raise sqlstate '23505' using message = 'This key changed or was removed.';
  end if;
end;
$$;

-- Expose only invoker wrappers. Only the metadata endpoint supports GET.
create function public.list_project_keys(p_org uuid)
returns table(project_id uuid, name text, owner_id uuid, version uuid)
language sql stable security invoker set search_path = '' as $$
  select * from void_access.list_project_keys(p_org) k order by k.project_id, k.name;
$$;
create function public.read_project_keys(p_org uuid, p_project uuid)
returns table(name text, value text, version uuid)
language sql security invoker set search_path = '' as $$
  select * from void_access.read_project_keys(p_org, p_project);
$$;
create function public.save_project_key(p_org uuid, p_project uuid, p_name text, p_value text, p_version uuid)
returns void language sql security invoker set search_path = '' as $$
  select void_access.save_project_key(p_org, p_project, p_name, p_value, p_version);
$$;
create function public.remove_project_key(p_org uuid, p_project uuid, p_name text, p_version uuid)
returns void language sql security invoker set search_path = '' as $$
  select void_access.remove_project_key(p_org, p_project, p_name, p_version);
$$;

revoke all on function
  public.list_project_keys(uuid), void_access.list_project_keys(uuid),
  public.read_project_keys(uuid,uuid), void_access.read_project_keys(uuid,uuid),
  public.save_project_key(uuid,uuid,text,text,uuid), void_access.save_project_key(uuid,uuid,text,text,uuid),
  public.remove_project_key(uuid,uuid,text,uuid), void_access.remove_project_key(uuid,uuid,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  public.list_project_keys(uuid), void_access.list_project_keys(uuid),
  public.read_project_keys(uuid,uuid), void_access.read_project_keys(uuid,uuid),
  public.save_project_key(uuid,uuid,text,text,uuid), void_access.save_project_key(uuid,uuid,text,text,uuid),
  public.remove_project_key(uuid,uuid,text,uuid), void_access.remove_project_key(uuid,uuid,text,uuid)
  to authenticated;
