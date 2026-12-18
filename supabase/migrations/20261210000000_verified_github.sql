-- Review bots run only for people whose GitHub account is verified, on repositories the people behind each bot can read;
-- and someone removed from an org can't join it again with the link they had.
--
-- Before this, a profile's GitHub account was whatever was written there (by the app, or by anyone with the account's
-- session, outside it), and a project's repository any repository: an account could have its own bot review another
-- company's pull requests, and read their diffs back from its runs.

-- ---- a profile's GitHub account: only the one its person signed in to GitHub as, through Supabase Auth (the GitHub
-- identity linked to their account), copied there by link_github(); the app no longer writes it. Those written before are
-- cleared, as nothing vouches for them.
revoke update (github_login, github_id) on public.profiles from authenticated;
update public.profiles set github_id = null, github_login = null;

-- The caller's linked GitHub identity copied to their profile (cleared, with none): its login, or null.
create function public.link_github() returns text language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  github auth.identities;
  login text;
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into github from auth.identities i where i.user_id = me and i.provider = 'github' order by i.created_at desc limit 1;
  login := coalesce(github.identity_data ->> 'user_name', github.identity_data ->> 'preferred_username');
  update public.profiles p set github_id = github.provider_id::bigint, github_login = login where p.id = me;
  return login;
end;
$$;

-- ---- review bots: who last changed each one. The runner reviews a pull request with a bot only if its last editor and its
-- project's creator can both read the repository on GitHub (apps/bots/src/webhook.ts), so nobody can point a bot at a
-- repository they can't read.
alter table public.pr_bots add column updated_by uuid default auth.uid() references auth.users (id) on delete set null;
update public.pr_bots set updated_by = created_by;

create function public.pr_bot_edited() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_by := coalesce((select auth.uid()), old.updated_by);
  return new;
end;
$$;

create trigger pr_bot_edited before update on public.pr_bots for each row execute function public.pr_bot_edited();

-- For the runner: as before, and each bot's readers, the GitHub logins of its project's creator and of its last editor
-- (null for one with no verified GitHub account, whose bot then doesn't run).
drop function public.pr_bots_for(text, bigint);
create function public.pr_bots_for(repo text, author_github_id bigint)
returns table (bot_id uuid, project_id uuid, name text, color text, charged_to uuid, readers text[])
language sql stable security definer set search_path = '' as $$
  select distinct on (b.id) b.id, b.project_id, b.name, b.color, a.id,
    array[(select c.github_login from public.profiles c where c.id = p.created_by), (select e.github_login from public.profiles e where e.id = b.updated_by)]
  from public.profiles a
  join public.org_members m on m.user_id = a.id
  join public.projects p on p.org_id = m.org_id and p.repo = pr_bots_for.repo
  join public.pr_bots b on b.project_id = p.id and b.enabled
  where a.github_id = author_github_id
  order by b.id, a.created_at;
$$;

-- How many runs an account's been charged for lately, which the runner counts before adding more (its limits).
create index pr_bot_runs_charged on public.pr_bot_runs (charged_to, queued_at);

-- ---- someone removed from an org: its invite link changes too, so the one they had no longer lets them back in
create or replace function public.remove_member(org uuid, person uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_owner(org) then
    raise exception 'Only the org’s owners can remove people from it.' using errcode = '42501';
  end if;
  if person = (select auth.uid()) then
    raise exception 'You can’t remove yourself: leave the org instead.';
  end if;
  delete from public.org_members m where m.org_id = org and m.user_id = person;
  update public.org_invites i set token = encode(extensions.gen_random_bytes(16), 'hex'), created_by = (select auth.uid()), created_at = now()
    where i.org_id = org;
end;
$$;

-- ---- who calls what
revoke execute on function public.link_github() from public, anon;
grant execute on function public.link_github() to authenticated;
revoke execute on function public.pr_bots_for(text, bigint) from public, anon, authenticated;
grant execute on function public.pr_bots_for(text, bigint) to service_role;
revoke execute on function public.pr_bot_edited() from public, anon, authenticated;
