-- Orgs, the tasks people share from the app, and PR bots. Every account has an org of its own, made with it; others join an
-- org through its invite link. A task its creator shares is kept here with its chats and their messages, for the org to read
-- and only the creator to change. A project's PR bots are kept here too: the runner (apps/bots) reads them with the service
-- role, which alone writes their runs. As in the accounts migration, row level security keeps each person to their orgs' rows,
-- and only the columns granted below can be written; invites, joining and leaving go through the functions below. New tables
-- get no privileges by default (Supabase's Data API, since October 2026), so each table's are granted here, the service role's
-- too.

create extension if not exists pgcrypto with schema extensions;

-- ---- profiles: a name to show org-mates
-- Google's name for the account, else its email's first part; the person can change it. Org-mates see it (with the GitHub
-- login) only through org_members_of(), never the email.
alter table public.profiles add column display_name text check (display_name is null or char_length(btrim(display_name)) between 1 and 100);

-- A new account's name: Google's (full_name, or name), else its email's first part.
create function public.name_from_auth(meta jsonb, email text) returns text language sql immutable set search_path = '' as $$
  select left(coalesce(nullif(btrim(meta ->> 'full_name'), ''), nullif(btrim(meta ->> 'name'), ''), nullif(split_part(email, '@', 1), ''), 'Someone'), 100);
$$;

update public.profiles p set display_name = public.name_from_auth(u.raw_user_meta_data, u.email) from auth.users u where u.id = p.id and p.display_name is null;

-- As before, and the name too: set as the account's made, and kept as the person has it after that (an email change keeps it).
create or replace function public.profile_for_user() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, display_name) values (new.id, new.email, public.name_from_auth(new.raw_user_meta_data, new.email))
    on conflict (id) do update set email = excluded.email, display_name = coalesce(public.profiles.display_name, excluded.display_name), updated_at = now();
  return new;
end;
$$;

grant update (display_name) on public.profiles to authenticated;

-- The runner finds a pull request's author by their GitHub account.
create index profiles_github_id on public.profiles (github_id) where github_id is not null;

-- ---- orgs: each account's own, and the ones it's joined
create table public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.org_members (
  org_id uuid not null references public.orgs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Owners rename the org, reset its invite link and remove people from it: its maker, to start with.
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create index org_members_user_id on public.org_members (user_id);

-- Each org's invite link, one at a time: a random 32-hex token, read and reset only through the functions below.
create table public.org_invites (
  org_id uuid primary key references public.orgs (id) on delete cascade,
  token text not null unique,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Whether the person signed in is in the org, or is one of its owners: for the policies, and the functions, below.
create function public.is_org_member(org uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.org_members m where m.org_id = org and m.user_id = (select auth.uid()));
$$;

create function public.is_org_owner(org uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.org_members m where m.org_id = org and m.user_id = (select auth.uid()) and m.role = 'owner');
$$;

alter table public.orgs enable row level security;
alter table public.org_members enable row level security;
alter table public.org_invites enable row level security;

create policy "Orgs: their members', to read" on public.orgs for select to authenticated using (public.is_org_member(id));
create policy "Org members: their org-mates, to read" on public.org_members for select to authenticated using (public.is_org_member(org_id));

revoke all on public.orgs, public.org_members, public.org_invites from anon, authenticated;
grant select on public.orgs, public.org_members to authenticated;
grant select, insert, update, delete on public.orgs, public.org_members, public.org_invites to service_role;

-- An account's own org, "<its name>’s org", with it as the owner: made with each new account, and here for those made before.
create function public.own_org_name(person text) returns text language sql immutable set search_path = '' as $$
  select left(person, 90) || '’s org';
$$;

create function public.org_for_user() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  org uuid;
begin
  insert into public.orgs (name, created_by) values (public.own_org_name(public.name_from_auth(new.raw_user_meta_data, new.email)), new.id) returning id into org;
  insert into public.org_members (org_id, user_id, role) values (org, new.id, 'owner');
  return new;
end;
$$;

create trigger org_for_new_user after insert on auth.users for each row execute function public.org_for_user();

with made as (
  insert into public.orgs (name, created_by)
  select public.own_org_name(coalesce(p.display_name, public.name_from_auth(u.raw_user_meta_data, u.email))), u.id
  from auth.users u left join public.profiles p on p.id = u.id
  where not exists (select 1 from public.org_members m where m.user_id = u.id)
  returning id, created_by
)
insert into public.org_members (org_id, user_id, role) select id, created_by, 'owner' from made;

-- An org has an owner while it has anyone: when its last owner's account is deleted, whoever's been in it longest becomes one.
-- An org with nobody left goes, with all it has.
create function public.org_member_gone() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.org_members m where m.org_id = old.org_id) then
    delete from public.orgs o where o.id = old.org_id;
  elsif old.role = 'owner' and not exists (select 1 from public.org_members m where m.org_id = old.org_id and m.role = 'owner') then
    update public.org_members m set role = 'owner'
      where m.org_id = old.org_id and m.user_id = (select n.user_id from public.org_members n where n.org_id = old.org_id order by n.joined_at, n.user_id limit 1);
  end if;
  return null;
end;
$$;

create trigger org_member_gone after delete on public.org_members for each row execute function public.org_member_gone();

-- ---- what the app does with orgs: each function checks who's asking, as the policies would
-- The orgs the person is in, the one they've been in longest (their own, as a rule) first.
create function public.my_orgs() returns table (id uuid, name text, role text) language sql stable security definer set search_path = '' as $$
  select o.id, o.name, m.role from public.org_members m join public.orgs o on o.id = m.org_id
  where m.user_id = (select auth.uid()) order by m.joined_at, o.name;
$$;

-- The org's invite link's token, made the first time it's asked for: any member can share it.
create function public.invite_link(org uuid) returns text language plpgsql security definer set search_path = '' as $$
declare
  link text;
begin
  if not public.is_org_member(org) then
    raise exception 'You’re not in that org.' using errcode = '42501';
  end if;
  insert into public.org_invites (org_id, token, created_by) values (org, encode(extensions.gen_random_bytes(16), 'hex'), (select auth.uid()))
    on conflict (org_id) do nothing;
  select i.token into link from public.org_invites i where i.org_id = org;
  return link;
end;
$$;

-- A new token for the org's invite link, so the old link no longer joins it: its owners only.
create function public.reset_invite(org uuid) returns text language plpgsql security definer set search_path = '' as $$
declare
  link text;
begin
  if not public.is_org_owner(org) then
    raise exception 'Only the org’s owners can reset its invite link.' using errcode = '42501';
  end if;
  insert into public.org_invites (org_id, token, created_by) values (org, encode(extensions.gen_random_bytes(16), 'hex'), (select auth.uid()))
    on conflict (org_id) do update set token = excluded.token, created_by = excluded.created_by, created_at = now()
    returning token into link;
  return link;
end;
$$;

-- Joins the org whose invite link has this token, as a member; already in it, nothing changes. The org, to say which it was.
create function public.accept_invite(token text) returns table (org_id uuid, org_name text) language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  joining uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in to join an org.' using errcode = '42501';
  end if;
  select i.org_id into joining from public.org_invites i where i.token = lower(btrim(accept_invite.token));
  if joining is null then
    raise exception 'That invite link isn’t one, or has been reset: ask for a new one.';
  end if;
  insert into public.org_members (org_id, user_id, role) values (joining, (select auth.uid()), 'member') on conflict do nothing;
  return query select o.id, o.name from public.orgs o where o.id = joining;
end;
$$;

-- Leaves the org, unless they're its only owner.
create function public.leave_org(org uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_member(org) then
    raise exception 'You’re not in that org.' using errcode = '42501';
  end if;
  if public.is_org_owner(org) and not exists (select 1 from public.org_members m where m.org_id = org and m.role = 'owner' and m.user_id <> (select auth.uid())) then
    raise exception 'You’re the org’s only owner, so you can’t leave it.';
  end if;
  delete from public.org_members m where m.org_id = org and m.user_id = (select auth.uid());
end;
$$;

-- Takes someone out of the org: its owners only, and not themselves (they leave instead). Their tasks stay with the org.
create function public.remove_member(org uuid, person uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_owner(org) then
    raise exception 'Only the org’s owners can remove people from it.' using errcode = '42501';
  end if;
  if person = (select auth.uid()) then
    raise exception 'You can’t remove yourself: leave the org instead.';
  end if;
  delete from public.org_members m where m.org_id = org and m.user_id = person;
end;
$$;

create function public.rename_org(org uuid, name text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_owner(org) then
    raise exception 'Only the org’s owners can rename it.' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(rename_org.name)), 0) not between 1 and 100 then
    raise exception 'An org’s name is 1 to 100 characters.';
  end if;
  update public.orgs o set name = btrim(rename_org.name) where o.id = org;
end;
$$;

-- The org's people, for its members: their names, GitHub logins and roles (never their emails). Nobody, for anyone else.
create function public.org_members_of(org uuid) returns table (user_id uuid, display_name text, github_login text, role text, joined_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id, p.display_name, p.github_login, m.role, m.joined_at
  from public.org_members m left join public.profiles p on p.id = m.user_id
  where m.org_id = org and public.is_org_member(org)
  order by m.joined_at, m.user_id;
$$;

-- ---- projects: a repository an org works on; its tasks and PR bots are under it
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  -- The repository's git remote as the app and the runner both write it (apps/bots/src/repo.ts): its host and path, lowercase,
  -- with no scheme, user, port or .git, as "github.com/owner/name".
  repo text not null check (repo = lower(repo) and repo ~ '^[a-z0-9.-]+(/[a-z0-9._-]+){2,}$' and repo !~ '\.git$'),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, repo),
  -- What tasks and bots refer to, so each is in its project's org.
  unique (id, org_id)
);

-- Whether the person signed in is in the project's org.
create function public.is_project_member(project uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.projects p join public.org_members m on m.org_id = p.org_id where p.id = project and m.user_id = (select auth.uid()));
$$;

alter table public.projects enable row level security;

create policy "Projects: their org's, to read" on public.projects for select to authenticated using (public.is_org_member(org_id));
create policy "Projects: their org's, to add" on public.projects for insert to authenticated with check (public.is_org_member(org_id));

revoke all on public.projects from anon, authenticated;
grant select on public.projects to authenticated;
grant insert (org_id, name, repo) on public.projects to authenticated;
grant select, insert, update, delete on public.projects to service_role;

-- ---- tasks: what people share from the app (its eye open), for their org to see; only the creator changes one, or its chats
create table public.tasks (
  id uuid primary key, -- the app's chat
  project_id uuid not null,
  org_id uuid not null,
  creator_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The creator's computer it lives on, with its worktrees and agents.
  device_id uuid references public.devices (id) on delete set null,
  title text,
  -- Where it is on its project's board, as its creator's app works it out.
  status text not null default 'unassigned' check (status in ('unassigned', 'needs_you', 'working', 'ready', 'in_pr', 'done')),
  branch text,
  pr_number int,
  pr_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  foreign key (project_id, org_id) references public.projects (id, org_id) on delete cascade
);

create index tasks_project_id on public.tasks (project_id);
create index tasks_org_id on public.tasks (org_id);

-- A task's chats: its Spec Manager, and an Agent chat for each of its branches.
create table public.task_chats (
  id uuid primary key, -- the app's thread
  task_id uuid not null references public.tasks (id) on delete cascade,
  kind text not null check (kind in ('manager', 'agent')),
  ordinal int not null default 0, -- an Agent chat's n
  title text,
  branch text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index task_chats_task_id on public.task_chats (task_id);

-- A chat's messages, as the app keeps them (the AI SDK's parts, tool output trimmed): written as a reply ends, and every few
-- seconds while it comes.
create table public.messages (
  id text primary key, -- the app's message
  chat_id uuid not null references public.task_chats (id) on delete cascade,
  seq int not null, -- its place in the chat
  role text not null,
  parts jsonb not null default '[]',
  done boolean not null default false, -- false while the reply's still coming
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Checked as a save ends, so a save may move messages along (one put in before the reply going).
  constraint messages_chat_seq unique (chat_id, seq) deferrable initially deferred
);

-- Whether the person signed in can read the task (they're in its org), or change it (they made it, and are still in it); and
-- the same for a chat, by its task.
create function public.can_read_task(task uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tasks t join public.org_members m on m.org_id = t.org_id where t.id = task and m.user_id = (select auth.uid()));
$$;

create function public.can_write_task(task uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.tasks t join public.org_members m on m.org_id = t.org_id and m.user_id = t.creator_id
    where t.id = task and t.creator_id = (select auth.uid())
  );
$$;

create function public.can_read_chat(chat uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.task_chats c join public.tasks t on t.id = c.task_id join public.org_members m on m.org_id = t.org_id
    where c.id = chat and m.user_id = (select auth.uid())
  );
$$;

create function public.can_write_chat(chat uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.task_chats c join public.tasks t on t.id = c.task_id join public.org_members m on m.org_id = t.org_id and m.user_id = t.creator_id
    where c.id = chat and t.creator_id = (select auth.uid())
  );
$$;

alter table public.tasks enable row level security;
alter table public.task_chats enable row level security;
alter table public.messages enable row level security;

create policy "Tasks: their org's, to read" on public.tasks for select to authenticated using (public.is_org_member(org_id));
create policy "Tasks: their own, to add" on public.tasks for insert to authenticated
  with check (
    creator_id = (select auth.uid()) and public.is_org_member(org_id)
    and (device_id is null or device_id in (select d.id from public.devices d where d.user_id = (select auth.uid())))
  );
create policy "Tasks: their own, to change" on public.tasks for update to authenticated
  using (creator_id = (select auth.uid()) and public.is_org_member(org_id))
  with check (
    creator_id = (select auth.uid()) and public.is_org_member(org_id)
    and (device_id is null or device_id in (select d.id from public.devices d where d.user_id = (select auth.uid())))
  );
create policy "Tasks: their own, to remove" on public.tasks for delete to authenticated using (creator_id = (select auth.uid()) and public.is_org_member(org_id));

create policy "Task chats: as their task, to read" on public.task_chats for select to authenticated using (public.can_read_task(task_id));
create policy "Task chats: their own task's, to add" on public.task_chats for insert to authenticated with check (public.can_write_task(task_id));
create policy "Task chats: their own task's, to change" on public.task_chats for update to authenticated
  using (public.can_write_task(task_id)) with check (public.can_write_task(task_id));
create policy "Task chats: their own task's, to remove" on public.task_chats for delete to authenticated using (public.can_write_task(task_id));

create policy "Messages: as their task, to read" on public.messages for select to authenticated using (public.can_read_chat(chat_id));
create policy "Messages: their own task's, to add" on public.messages for insert to authenticated with check (public.can_write_chat(chat_id));
create policy "Messages: their own task's, to change" on public.messages for update to authenticated
  using (public.can_write_chat(chat_id)) with check (public.can_write_chat(chat_id));
create policy "Messages: their own task's, to remove" on public.messages for delete to authenticated using (public.can_write_chat(chat_id));

-- The app keeps these rows up to date with upserts, which send a row's every column again, its ids too: so updating the ids
-- is granted, and the trigger below keeps them as they were. updated_at is the database's; creator_id is whoever adds the task.
revoke all on public.tasks, public.task_chats, public.messages from anon, authenticated;
grant select, delete on public.tasks, public.task_chats, public.messages to authenticated;
grant insert (id, project_id, org_id, device_id, title, status, branch, pr_number, pr_url, created_at, deleted_at),
  update (id, project_id, org_id, device_id, title, status, branch, pr_number, pr_url, created_at, deleted_at) on public.tasks to authenticated;
grant insert (id, task_id, kind, ordinal, title, branch, created_at), update (id, task_id, kind, ordinal, title, branch, created_at) on public.task_chats to authenticated;
grant insert (id, chat_id, seq, role, parts, done, created_at), update (id, chat_id, seq, role, parts, done, created_at) on public.messages to authenticated;
grant select, insert, update, delete on public.tasks, public.task_chats, public.messages to service_role;

-- What a row keeps once it's made (the trigger's arguments): an update may send it again, as an upsert does, but not change it.
create function public.keep_columns() returns trigger language plpgsql set search_path = '' as $$
declare
  col text;
  changed boolean;
begin
  foreach col in array tg_argv loop
    execute format('select ($1).%1$I is distinct from ($2).%1$I', col) into changed using new, old;
    if changed then
      raise exception '%.% can’t be changed.', tg_table_name, col using errcode = '42501';
    end if;
  end loop;
  return new;
end;
$$;

create trigger tasks_keep_columns before update on public.tasks for each row execute function public.keep_columns('id', 'project_id', 'org_id', 'creator_id');
create trigger task_chats_keep_columns before update on public.task_chats for each row execute function public.keep_columns('id', 'task_id');
create trigger messages_keep_columns before update on public.messages for each row execute function public.keep_columns('id', 'chat_id');

-- ---- PR bots: a project's, shared by its org; the runner reviews each pull request in the project's repository with them
create table public.pr_bots (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  org_id uuid not null,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  -- Its color in the app, which names its check and starts its comments ("red-bot"): one bot of each color in a project.
  color text not null check (color in ('red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink')),
  -- What it checks a pull request for: its system prompt, which the runner frames.
  system_prompt text not null default '' check (char_length(system_prompt) <= 20000),
  enabled boolean not null default true,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, color),
  -- What its runs refer to, so each is in its bot's project.
  unique (id, project_id),
  foreign key (project_id, org_id) references public.projects (id, org_id) on delete cascade
);

-- A bot's review of one commit of a pull request. No code or diff is kept.
create table public.pr_bot_runs (
  id uuid primary key default gen_random_uuid(),
  bot_id uuid not null,
  project_id uuid not null,
  -- The account its credits are charged to: the pull request's author's.
  charged_to uuid references auth.users (id) on delete set null,
  repo text not null, -- as the project's
  pr_number int not null,
  pr_title text,
  head_sha text not null, -- the commit reviewed
  -- The GitHub App's installation on the repository, from the webhook: the runner's GitHub token is for it.
  installation_id bigint,
  status text not null default 'queued' check (status in ('queued', 'running', 'passed', 'failed', 'errored', 'skipped')),
  summary text, -- the verdict in a line
  comment text, -- the feedback, in Markdown
  comment_url text, -- on a fail, the bot's comment on the pull request
  check_run_id bigint, -- the bot's check on the commit
  error text,
  model text,
  input_tokens int,
  output_tokens int,
  credits numeric,
  attempt int not null default 0,
  queued_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  unique (bot_id, head_sha),
  foreign key (bot_id, project_id) references public.pr_bots (id, project_id) on delete cascade
);

create index pr_bot_runs_pull on public.pr_bot_runs (project_id, pr_number);

alter table public.pr_bots enable row level security;
alter table public.pr_bot_runs enable row level security;

create policy "PR bots: their org's, to read" on public.pr_bots for select to authenticated using (public.is_org_member(org_id));
create policy "PR bots: their org's, to add" on public.pr_bots for insert to authenticated with check (public.is_org_member(org_id));
create policy "PR bots: their org's, to change" on public.pr_bots for update to authenticated
  using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));
create policy "PR bots: their org's, to remove" on public.pr_bots for delete to authenticated using (public.is_org_member(org_id));
create policy "PR bot runs: their project's org's, to read" on public.pr_bot_runs for select to authenticated using (public.is_project_member(project_id));

revoke all on public.pr_bots, public.pr_bot_runs from anon, authenticated;
grant select, delete on public.pr_bots to authenticated;
grant insert (id, project_id, org_id, name, color, system_prompt, enabled), update (name, color, system_prompt, enabled) on public.pr_bots to authenticated;
grant select on public.pr_bot_runs to authenticated;
grant select, insert, update, delete on public.pr_bots, public.pr_bot_runs to service_role;

-- For the runner (the service role): the enabled bots of the projects with this repository, in the orgs of the account whose
-- profile has the pull request's author's GitHub account, each with the account its run is charged to.
create function public.pr_bots_for(repo text, author_github_id bigint) returns table (bot_id uuid, project_id uuid, name text, color text, charged_to uuid)
language sql stable security definer set search_path = '' as $$
  select distinct on (b.id) b.id, b.project_id, b.name, b.color, a.id
  from public.profiles a
  join public.org_members m on m.user_id = a.id
  join public.projects p on p.org_id = m.org_id and p.repo = pr_bots_for.repo
  join public.pr_bots b on b.project_id = p.id and b.enabled
  where a.github_id = author_github_id
  order by b.id, a.created_at;
$$;

-- ---- kept up to date by the database
create trigger tasks_updated_at before update on public.tasks for each row execute function public.touch_updated_at();
create trigger task_chats_updated_at before update on public.task_chats for each row execute function public.touch_updated_at();
create trigger messages_updated_at before update on public.messages for each row execute function public.touch_updated_at();
create trigger pr_bots_updated_at before update on public.pr_bots for each row execute function public.touch_updated_at();

-- ---- live: changes to these rows as they're made (Realtime's Postgres Changes, row level security applying), and private
-- channels, authorized on realtime.messages. A task's channel, "task:<id>", carries its replies as they stream: its org hears
-- it, only its creator sends on it. An org's, "org:<id>", carries who's online: its members each tell and hear it.
alter publication supabase_realtime add table public.tasks, public.task_chats, public.messages, public.pr_bots, public.pr_bot_runs;

-- The id in the topic of the channel being joined, if it's "<kind>:<uuid>"; null for any other topic.
create function public.topic_id(kind text) returns uuid language sql stable set search_path = '' as $$
  select case when realtime.topic() ~* ('^' || kind || ':[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then substr(realtime.topic(), char_length(kind) + 2)::uuid end;
$$;

create policy "Live: a task's channel, heard by its org" on realtime.messages for select to authenticated using (public.can_read_task(public.topic_id('task')));
create policy "Live: a task's channel, sent on by its creator" on realtime.messages for insert to authenticated with check (public.can_write_task(public.topic_id('task')));
create policy "Live: an org's channel, heard by its members" on realtime.messages for select to authenticated using (public.is_org_member(public.topic_id('org')));
create policy "Live: an org's channel, sent on by its members" on realtime.messages for insert to authenticated with check (public.is_org_member(public.topic_id('org')));

-- ---- who calls what
-- The app (signed in): the functions above it calls, and the checks its policies make.
revoke execute on function public.my_orgs(), public.invite_link(uuid), public.reset_invite(uuid), public.accept_invite(text), public.leave_org(uuid),
  public.remove_member(uuid, uuid), public.rename_org(uuid, text), public.org_members_of(uuid), public.is_org_member(uuid), public.is_org_owner(uuid),
  public.is_project_member(uuid), public.can_read_task(uuid), public.can_write_task(uuid), public.can_read_chat(uuid), public.can_write_chat(uuid),
  public.topic_id(text) from public, anon;
grant execute on function public.my_orgs(), public.invite_link(uuid), public.reset_invite(uuid), public.accept_invite(text), public.leave_org(uuid),
  public.remove_member(uuid, uuid), public.rename_org(uuid, text), public.org_members_of(uuid), public.is_org_member(uuid), public.is_org_owner(uuid),
  public.is_project_member(uuid), public.can_read_task(uuid), public.can_write_task(uuid), public.can_read_chat(uuid), public.can_write_chat(uuid),
  public.topic_id(text) to authenticated;

-- The runner only.
revoke execute on function public.pr_bots_for(text, bigint) from public, anon, authenticated;
grant execute on function public.pr_bots_for(text, bigint) to service_role;

-- Only for the triggers and functions above: nobody calls these through the Data API.
revoke execute on function public.name_from_auth(jsonb, text), public.own_org_name(text), public.org_for_user(), public.org_member_gone(),
  public.keep_columns() from public, anon, authenticated;
