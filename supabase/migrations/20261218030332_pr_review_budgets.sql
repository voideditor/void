-- The runner alone may enumerate reviewers. Require the three accounts' current
-- GitHub links and team memberships. The runner verifies numeric IDs as well as
-- permissions because GitHub logins can change hands.
drop function public.pr_bots_for(text, bigint);
create function public.pr_bots_for(repo text, author_github_id bigint)
returns table (bot_id uuid, project_id uuid, name text, color text, charged_to uuid, readers text[], reader_ids bigint[])
language sql stable security definer set search_path = '' as $$
  select b.id, b.project_id, b.name, b.color, a.id,
    array[c.github_login, e.github_login], array[c.github_id, e.github_id]
  from public.profiles a
  join auth.identities ai on ai.user_id = a.id and ai.provider = 'github' and ai.provider_id = a.github_id::text
  join public.org_members m on m.user_id = a.id
  join public.projects p on p.org_id = m.org_id and p.repo = pr_bots_for.repo and p.removed_at is null
  join public.pr_bots b on b.project_id = p.id and b.enabled
  join public.org_members cm on cm.org_id = p.org_id and cm.user_id = p.created_by
  join public.org_members em on em.org_id = p.org_id and em.user_id = b.updated_by
  join public.profiles c on c.id = cm.user_id
  join public.profiles e on e.id = em.user_id
  join auth.identities ci on ci.user_id = c.id and ci.provider = 'github' and ci.provider_id = c.github_id::text
  join auth.identities ei on ei.user_id = e.id and ei.provider = 'github' and ei.provider_id = e.github_id::text
  where a.github_id = author_github_id
  order by b.id
  limit 64;
$$;
revoke execute on function public.pr_bots_for(text, bigint) from public, anon, authenticated;
grant execute on function public.pr_bots_for(text, bigint) to service_role;

-- Private reservations survive bot, team and account deletion. No diffs,
-- prompts, repository names or reviews. Purge expired entries on new work.
create schema if not exists private;
create table private.pr_review_budget (
  run_id uuid primary key,
  charged_to uuid,
  project_id uuid not null,
  pr_number int not null,
  queued_at timestamptz not null,
  first_call timestamptz,
  second_call timestamptz
);
alter table private.pr_review_budget enable row level security;
revoke all on private.pr_review_budget from public, anon, authenticated, service_role;

-- The maximum number of new reservations is small. Serialize just the two
-- admission checks, never external work. READ COMMITTED gives the next query
-- a fresh snapshot after the lock. Other isolation levels fail closed.
create function private.pr_review_lock() returns timestamptz
language plpgsql set search_path = '' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Review reservations require read committed isolation';
  end if;
  perform pg_advisory_xact_lock(158203476, 1);
  return clock_timestamp();
end;
$$;
revoke execute on function private.pr_review_lock() from public, anon, authenticated, service_role;

create function private.queue_pr_review() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  stamp timestamptz := private.pr_review_lock();
begin
  -- An upsert on a repeated delivery must not spend a second slot.
  if new.charged_to is null or exists (
    select from public.pr_bot_runs r where r.bot_id = new.bot_id and r.head_sha = new.head_sha
  ) then return null; end if;
  delete from private.pr_review_budget
  where queued_at <= stamp - interval '744 hours'
    and coalesce(second_call, first_call, '-infinity') <= stamp - interval '744 hours';
  if exists (
    select from private.pr_review_budget
    where queued_at > stamp - interval '744 hours'
    having count(*) >= 200
      or count(*) filter (where queued_at > stamp - interval '24 hours') >= 40
      or count(*) filter (where charged_to = new.charged_to and queued_at > stamp - interval '24 hours') >= 40
      or count(*) filter (where project_id = new.project_id and pr_number = new.pr_number
                            and queued_at > stamp - interval '1 hour') >= 16
  ) then return null; end if;
  new.queued_at := stamp;
  insert into private.pr_review_budget (run_id, charged_to, project_id, pr_number, queued_at)
    values (new.id, new.charged_to, new.project_id, new.pr_number, stamp);
  return new;
end;
$$;
revoke execute on function private.queue_pr_review() from public, anon, authenticated, service_role;
create trigger queue_pr_review before insert on public.pr_bot_runs for each row execute function private.queue_pr_review();

-- Include recent runs from before deployment in the queue limits.
insert into private.pr_review_budget (run_id, charged_to, project_id, pr_number, queued_at)
select id, charged_to, project_id, pr_number, queued_at from public.pr_bot_runs
where queued_at > now() - interval '744 hours';

-- Reserve every request before sending it, including retries and follow-up
-- turns. Each run has at most two calls. No refunds on ambiguous failures.
create function public.reserve_pr_review_call(run_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  stamp timestamptz := private.pr_review_lock();
begin
  if not exists (
    select from public.pr_bot_runs r
    join public.pr_bots b on b.id = r.bot_id and b.enabled and b.updated_at <= r.queued_at
    join public.projects p on p.id = r.project_id and p.removed_at is null
    join public.org_members m on m.org_id = p.org_id and m.user_id = r.charged_to
    where r.id = reserve_pr_review_call.run_id and r.status = 'running'
  ) or exists (
    select from private.pr_review_budget
    where first_call > stamp - interval '744 hours' or second_call > stamp - interval '744 hours'
    having count(*) filter (where first_call > stamp - interval '24 hours')
         + count(*) filter (where second_call > stamp - interval '24 hours') >= 40
        or count(*) filter (where first_call > stamp - interval '744 hours')
         + count(*) filter (where second_call > stamp - interval '744 hours') >= 200
  ) then return false; end if;
  update private.pr_review_budget b
    set first_call = coalesce(b.first_call, stamp),
        second_call = case when b.first_call is not null then stamp end
    where b.run_id = reserve_pr_review_call.run_id and b.second_call is null and b.queued_at > stamp - interval '24 hours';
  return found;
end;
$$;
revoke execute on function public.reserve_pr_review_call(uuid) from public, anon, authenticated;
grant execute on function public.reserve_pr_review_call(uuid) to service_role;

-- Persist the model result before posting to GitHub. A retried delivery can
-- then finish the check without buying the same review again.
alter table public.pr_bot_runs add column review_verdict text check (review_verdict in ('pass','fail'));
