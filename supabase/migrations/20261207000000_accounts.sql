-- Void's accounts (the README's "What Void keeps about its users"): a profile for each person signed in with Supabase
-- Auth, and the computers they use the app on. Each person reads and changes only their own rows (row level security), and
-- only the columns granted below; nothing else is reachable through the Data API.

-- ---- profiles: one per account
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  -- The account's email, as Supabase Auth has it (Google's, or the one signed up with): kept by the triggers below, not the app.
  email text,
  -- The GitHub account signed in to in the app (its getting-started step 2), as the app reports it.
  github_login text,
  github_id bigint,
  -- Usage data (PostHog): on unless the person turns on Privacy mode, or says no in the getting-started step 4.
  analytics_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Profiles: their own, to read" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "Profiles: their own, to change" on public.profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

grant select on public.profiles to authenticated;
grant update (github_login, github_id, analytics_enabled) on public.profiles to authenticated;

-- ---- devices: one per computer each person signs in on
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The app's random ID for its install, made the first time it runs: the same ID its usage data goes by.
  install_id uuid not null,
  platform text not null, -- darwin, win32, linux
  arch text not null, -- arm64, x64
  os_version text,
  app_version text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  unique (user_id, install_id)
);

alter table public.devices enable row level security;

create policy "Devices: their own, to read" on public.devices for select to authenticated using ((select auth.uid()) = user_id);
create policy "Devices: their own, to add" on public.devices for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Devices: their own, to change" on public.devices for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Devices: their own, to remove" on public.devices for delete to authenticated using ((select auth.uid()) = user_id);

grant select, delete on public.devices to authenticated;
grant insert (install_id, platform, arch, os_version, app_version) on public.devices to authenticated;
grant update (platform, arch, os_version, app_version, last_seen) on public.devices to authenticated;

-- The app, as it opens signed in: this computer, added the first time, else seen again (its versions as they are now).
create function public.device_seen(install uuid, platform text, arch text, os_version text, app_version text) returns void
language sql security invoker set search_path = '' as $$
  insert into public.devices (install_id, platform, arch, os_version, app_version)
  values (install, platform, arch, os_version, app_version)
  on conflict (user_id, install_id) do update
    set platform = excluded.platform, arch = excluded.arch, os_version = excluded.os_version, app_version = excluded.app_version, last_seen = now();
$$;

revoke execute on function public.device_seen(uuid, text, text, text, text) from public, anon;
grant execute on function public.device_seen(uuid, text, text, text, text) to authenticated;

-- ---- kept up to date by the database
-- A profile for each new account, with its email; and the email again whenever the account's changes.
create function public.profile_for_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
    on conflict (id) do update set email = excluded.email, updated_at = now();
  return new;
end;
$$;

create trigger profile_for_new_user after insert on auth.users for each row execute function public.profile_for_user();
create trigger profile_email_changed after update of email on auth.users for each row
  when (old.email is distinct from new.email) execute function public.profile_for_user();

create function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_updated_at before update on public.profiles for each row execute function public.touch_updated_at();

-- Only for the triggers above: nobody calls these through the Data API.
revoke execute on function public.profile_for_user() from public, anon, authenticated;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
