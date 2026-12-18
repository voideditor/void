-- Void's Data API. Preserve the columns required for upserts and device_seen().
-- Older projects granted table maintenance rights independently of DML and RLS.
set local lock_timeout = '5s';
revoke all on public.profiles, public.devices from public, anon, authenticated;
grant select on public.profiles, public.devices to authenticated;
grant update (analytics_enabled, display_name) on public.profiles to authenticated;
grant delete, insert (install_id, platform, arch, os_version, app_version),
  update (platform, arch, os_version, app_version, last_seen) on public.devices to authenticated;
revoke execute on function public.touch_task_updated_at() from public, anon, authenticated;
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end;
$$;

-- The Data API exposes public. Nothing in this schema is a REST endpoint.
create schema void_access;
revoke all on schema void_access from public, anon, authenticated, service_role;
grant usage on schema void_access to anon, authenticated;

-- One counter per subject and scope, reused across windows. No content, IPs or request logs.
-- A row lock on UPSERT serializes concurrent reservations. A failed quota check rolls
-- back the statement and all its counters, including the rest of an upsert batch.
create table void_access.usage_windows (
  subject uuid not null,
  scope text not null,
  started timestamptz not null,
  writes bigint not null,
  bytes bigint not null,
  primary key (subject, scope)
);
alter table void_access.usage_windows enable row level security;
revoke all on void_access.usage_windows from public, anon, authenticated, service_role;

create function void_access.charge(who uuid, budget text, period text, n bigint, amount bigint,
  max_writes bigint, max_bytes bigint) returns void language plpgsql set search_path = '' as $$
declare
  boundary timestamptz := date_trunc(period, statement_timestamp(), 'UTC');
  retry int;
  used void_access.usage_windows;
begin
  insert into void_access.usage_windows as u (subject, scope, started, writes, bytes)
    values (who, budget, boundary, n, amount)
    on conflict (subject, scope) do update set
      started = greatest(u.started, excluded.started),
      writes = case when u.started < excluded.started then 0 else u.writes end + excluded.writes,
      bytes = case when u.started < excluded.started then 0 else u.bytes end + excluded.bytes
    returning * into used;
  if used.writes > max_writes or used.bytes > max_bytes then
    retry := greatest(1, ceil(extract(epoch from used.started + ('1 ' || period)::interval - clock_timestamp()))::int);
    raise sqlstate 'PT429' using message = format('Reached the %s limit. Try again in %s seconds.', budget, retry), detail = retry::text;
  end if;
end;
$$;
revoke all on function void_access.charge(uuid,text,text,bigint,bigint,bigint,bigint) from public, anon, authenticated, service_role;

-- Charge each actual new row once, including updates done by upserts and owner-authorized
-- RPCs. Never charge cleanup DELETEs. Auth provisioning and service jobs have no user JWT.
-- Count serialized bytes, not the compressed on-disk representation. Only positive growth
-- per statement goes against daily budgets, so replaying the same transcript doesn't fill them.
create function void_access.meter_changes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  n bigint;
  amount bigint;
  growth bigint;
  daily integer;
begin
  if me is null then return null; end if;
  select count(*), sum(octet_length(to_jsonb(r)::text)) into n, amount from changed_rows r;
  if n = 0 then return null; end if;
  perform void_access.charge(me, 'per-minute write', 'minute', n, amount, 2000, 67108864);
  perform void_access.charge(me, 'hourly write', 'hour', n, amount, 12000, 536870912);

  growth := amount;
  if tg_op = 'UPDATE' then
    select amount - sum(octet_length(to_jsonb(r)::text)) into growth from previous_rows r;
  else
    daily := case tg_table_name
      when 'orgs' then 10 when 'org_members' then 50 when 'projects' then 100
      when 'devices' then 20 when 'pr_bots' then 100 end;
    if daily is not null then
      perform void_access.charge(me, 'daily ' || tg_table_name || ' creation', 'day', n, 0, daily, 0);
    end if;
  end if;
  if growth > 0 then
    perform void_access.charge(me, 'daily data growth', 'day', 0, growth, 0, 134217728);
    perform void_access.charge('00000000-0000-0000-0000-000000000000', 'platform daily data growth', 'day', 0, growth, 0, 536870912);
  end if;
  return null;
end;
$$;
revoke all on function void_access.meter_changes() from public, anon, authenticated, service_role;

do $$
declare
  target text;
begin
  foreach target in array array['orgs','org_members','org_invites','profiles','devices','projects',
    'tasks','task_chats','messages','pr_bots','memory_preferences','memories'] loop
    execute format('create trigger meter_inserts after insert on public.%I referencing new table as changed_rows
      for each statement execute function void_access.meter_changes()', target);
    execute format('create trigger meter_updates after update on public.%I referencing old table as previous_rows
      new table as changed_rows for each statement execute function void_access.meter_changes()', target);
  end loop;
end;
$$;

-- Bound raw input, including whitespace and highly compressible JSON. Keep title and branch
-- metadata generous enough for desktop. Never read or rewrite historical payloads at rollout.
create function void_access.check_row_bytes() returns trigger language plpgsql set search_path = '' as $$
declare
  too_large boolean;
begin
  case tg_table_name
    when 'messages' then
      too_large := octet_length(new.id) > 256 or octet_length(new.role) > 64
        or jsonb_typeof(new.parts) <> 'array' or octet_length(new.parts::text) > 1048576;
    when 'tasks' then
      too_large := octet_length(new.title) > 16384 or octet_length(new.branch) > 2048 or octet_length(new.pr_url) > 4096;
    when 'task_chats' then
      too_large := octet_length(new.title) > 16384 or octet_length(new.branch) > 2048;
    when 'devices' then
      too_large := octet_length(new.platform) > 128 or octet_length(new.arch) > 128
        or octet_length(new.os_version) > 256 or octet_length(new.app_version) > 256;
    when 'profiles' then too_large := octet_length(new.display_name) > 400;
    when 'projects' then too_large := octet_length(new.name) > 800 or octet_length(new.repo) > 1024;
    when 'pr_bots' then too_large := octet_length(new.name) > 240;
  end case;
  if too_large then
    raise sqlstate 'PT413' using message = 'This item is too large or has an invalid format. Shorten it before sharing.';
  end if;
  return new;
end;
$$;
revoke all on function void_access.check_row_bytes() from public, anon, authenticated, service_role;
do $$
declare
  target text;
begin
  foreach target in array array['profiles','devices','projects','tasks','task_chats','messages','pr_bots'] loop
    execute format('create trigger check_row_bytes before insert or update on public.%I
      for each row execute function void_access.check_row_bytes()', target);
  end loop;
end;
$$;

-- Keep the team checks and synchronize link acceptance with token rotation. The old
-- token cannot be accepted while a removal is in progress. Recheck membership after
-- obtaining the link so a concurrent removal cannot reveal the replacement token.
create or replace function public.accept_invite(token text) returns table (org_id uuid, org_name text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  joining uuid;
begin
  if auth.uid() is null then raise exception 'Sign in to join a team.' using errcode = '42501'; end if;
  if octet_length(token) <= 128 then
    select i.org_id into joining from public.org_invites i
      where i.token = lower(btrim(accept_invite.token)) for update;
  end if;
  if joining is null then raise exception 'That invite link is invalid or has been reset. Ask for a new one.'; end if;
  insert into public.org_members (org_id, user_id, role) values (joining, auth.uid(), 'member') on conflict do nothing;
  return query select o.id, o.name from public.orgs o where o.id = joining;
end;
$$;

create or replace function public.remove_member(org uuid, person uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_owner(org) then
    raise exception 'Only the team’s owners can remove people from it.' using errcode = '42501';
  end if;
  if person = auth.uid() then raise exception 'You can’t remove yourself. Leave the team instead.'; end if;
  update public.org_invites i set token = encode(extensions.gen_random_bytes(16), 'hex'),
    created_by = auth.uid(), created_at = now() where i.org_id = org;
  delete from public.org_members m where m.org_id = org and m.user_id = person;
end;
$$;

create or replace function public.invite_link(org uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  link text;
begin
  if not public.is_org_member(org) then raise exception 'You’re not in that team.' using errcode = '42501'; end if;
  insert into public.org_invites (org_id, token, created_by) values (org, encode(extensions.gen_random_bytes(16), 'hex'), auth.uid())
    on conflict (org_id) do nothing;
  select i.token into link from public.org_invites i where i.org_id = org for share;
  if not public.is_org_member(org) then raise exception 'You’re not in that team.' using errcode = '42501'; end if;
  return link;
end;
$$;

-- Only the creator may still read a task marked deleted, including descendants.
alter policy "Tasks: their org's, to read" on public.tasks
  using (public.is_org_member(org_id) and (deleted_at is null or creator_id = (select auth.uid())));
create or replace function public.can_read_task(task uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select from public.tasks t join public.org_members m on m.org_id = t.org_id
    where t.id = task and m.user_id = (select auth.uid()) and (t.deleted_at is null or t.creator_id = m.user_id));
$$;
create or replace function public.can_read_chat(chat uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select from public.task_chats c join public.tasks t on t.id = c.task_id
    join public.org_members m on m.org_id = t.org_id
    where c.id = chat and m.user_id = (select auth.uid()) and (t.deleted_at is null or t.creator_id = m.user_id));
$$;

create or replace function public.set_task_ranks(ranks jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(ranks) is distinct from 'array' then raise exception 'Expected an array.' using errcode = '22023'; end if;
  if jsonb_array_length(ranks) > 1000 or octet_length(ranks::text) > 524288 then
    raise sqlstate 'PT413' using message = 'Reorder at most 1,000 tasks at a time.';
  end if;
  update public.tasks t set rank = r.rank
    from jsonb_to_recordset(ranks) as r(id uuid, rank text)
    where t.id = r.id and t.deleted_at is null and public.is_org_member(t.org_id)
      and char_length(r.rank) between 1 and 200 and t.rank is distinct from r.rank;
end;
$$;

-- Serialize the small, public contact form independently of signed-in traffic.
create or replace function public.send_enterprise_inquiry(name text, email text, role text, reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  address text;
  stamp timestamptz;
  resume_at timestamptz;
  retry int;
begin
  if octet_length(name) > 800 or octet_length(email) > 1280 or octet_length(role) > 800 or octet_length(reason) > 20000
    or char_length(name) > 200 or char_length(email) > 320 or char_length(role) > 200 or char_length(reason) > 5000 then
    raise sqlstate 'PT413' using message = 'Please shorten your inquiry.';
  end if;
  address := lower(btrim(email));
  if coalesce(btrim(name), '') = '' then raise exception 'Enter your name.' using errcode = '22023'; end if;
  if address is null or address !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'That isn’t an email address.' using errcode = '22023';
  end if;
  if coalesce(btrim(role), '') = '' then raise exception 'Enter your role.' using errcode = '22023'; end if;
  if current_setting('transaction_isolation') <> 'read committed' or not pg_try_advisory_xact_lock(158203476, 2) then
    raise sqlstate 'PT429' using message = 'The contact form is busy. Try again in a few seconds.', detail = '3';
  end if;
  stamp := clock_timestamp();
  if exists (select from public.enterprise_inquiries i where i.email = address and i.created_at > stamp - interval '1 minute') then
    return;
  end if;
  select i.created_at + interval '10 minutes' into resume_at from public.enterprise_inquiries i
    where i.created_at > stamp - interval '10 minutes' order by i.created_at desc offset 59 limit 1;
  if found then
    retry := greatest(1, ceil(extract(epoch from resume_at - stamp))::int);
    raise sqlstate 'PT429' using message = format('Too many inquiries. Try again in %s seconds.', retry), detail = retry::text;
  end if;
  perform void_access.charge('00000000-0000-0000-0000-000000000000','daily inquiry','day',1,0,250,0);
  insert into public.enterprise_inquiries (name, email, role, reason, created_at)
    values (btrim(name), address, btrim(role), nullif(btrim(reason), ''), stamp);
end;
$$;

-- Keep policy helpers away from REST. Policies retain the original function OIDs.
alter function public.can_read_task(uuid) set schema void_access;
alter function public.can_read_chat(uuid) set schema void_access;
alter function public.can_write_task(uuid) set schema void_access;
alter function public.can_write_chat(uuid) set schema void_access;
alter function public.is_project_member(uuid) set schema void_access;
alter function public.topic_id(text) set schema void_access;

-- Keep existing RPC signatures. Only the checked implementation in the unexposed
-- schema runs with elevated privileges. The two membership helpers are also used
-- by name by team RPCs. Revoke the default function grants on every new wrapper.
do $$
declare
  f record;
  params text;
  callers text;
begin
  for f in
    select oid::regprocedure as signature, proname, pronargs, proretset, provolatile,
      pg_get_function_arguments(oid) as args, pg_get_function_result(oid) as result,
      oidvectortypes(proargtypes) as argtypes
    from pg_proc where pronamespace = 'public'::regnamespace and prosecdef and proname in (
      'accept_invite','create_team','delete_org','invite_link','is_org_member','is_org_owner',
      'leave_org','link_github','my_orgs','org_members_of','remove_member','rename_org','reset_invite',
      'send_enterprise_inquiry','set_task_ranks')
  loop
    select coalesce(string_agg('$' || i, ', ' order by i),'') into params from generate_series(1,f.pronargs) i;
    callers := case when f.proname = 'send_enterprise_inquiry' then 'anon, authenticated' else 'authenticated' end;
    execute format('alter function %s set schema void_access', f.signature);
    execute format('revoke all on function void_access.%I(%s) from public, anon, authenticated, service_role', f.proname, f.argtypes);
    execute format('grant execute on function void_access.%I(%s) to %s', f.proname, f.argtypes, callers);
    execute format('create function public.%I(%s) returns %s language sql %s security invoker set search_path = '''' as %L',
      f.proname, f.args, f.result, case when f.provolatile = 's' then 'stable' else 'volatile' end,
      format('select %svoid_access.%I(%s)', case when f.proretset then '* from ' else '' end, f.proname, params));
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated, service_role', f.proname, f.argtypes);
    execute format('grant execute on function public.%I(%s) to %s', f.proname, f.argtypes, callers);
  end loop;
end;
$$;

-- Cover the foreign keys used by cascading cleanup and team/author lookups.
create index org_invites_creator on public.org_invites(created_by);
create index orgs_creator on public.orgs(created_by);
create index projects_creator on public.projects(created_by);
create index tasks_creator on public.tasks(creator_id);
create index tasks_device on public.tasks(device_id);
create index tasks_project_org on public.tasks(project_id, org_id);
create index pr_bots_creator on public.pr_bots(created_by);
create index pr_bots_editor on public.pr_bots(updated_by);
create index pr_bots_project_org on public.pr_bots(project_id, org_id);
create index pr_bot_runs_bot_project on public.pr_bot_runs(bot_id, project_id);

notify pgrst, 'reload schema';
