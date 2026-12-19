-- Deleting a team project is separate from older clients' reversible
-- remove_team_project. Leave previously removed projects and their data alone.
set local lock_timeout = '5s';
alter table public.projects add column deleted_before timestamptz;

-- A device that was offline may still try to publish a deleted project's
-- sessions after another member adds the repository back. Preserve the
-- existing team and author checks, and reject those stale uploads too.
create policy "Tasks: no replay after project deletion" on public.tasks
  as restrictive for insert to authenticated with check (
    exists (select from public.projects p where p.id = tasks.project_id
      and (p.deleted_before is null or (p.removed_at is null and tasks.created_at > p.deleted_before)))
  );
create policy "PR bots: no inserts on deleted projects" on public.pr_bots
  as restrictive for insert to authenticated with check (
    exists (select from public.projects p where p.id = pr_bots.project_id
      and (p.deleted_before is null or p.removed_at is null))
  );

-- Only this operation can delete a project. Use its exact team and active
-- project ID so repeating a request can never delete a replacement project.
create function void_access.delete_team_project(p_org uuid, p_project uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  repository text;
  cutoff timestamptz;
begin
  perform 1 from public.org_members m where m.org_id = p_org and m.user_id = auth.uid() for key share;
  if not found then raise sqlstate '42501' using message = 'This project is unavailable.'; end if;

  -- Foreign keys remove shared tasks, chats, memories, bots and project keys.
  -- The key deletion trigger also removes each Vault value in this transaction.
  delete from public.projects p where p.org_id = p_org and p.id = p_project and p.removed_at is null
    returning p.repo into repository;
  if not found then raise sqlstate '42501' using message = 'This project is unavailable.'; end if;

  -- Older clients automatically add missing repositories during sync. Give
  -- them a removed marker with a fresh ID and default settings. Only explicitly
  -- adding the repository back clears removed_at. The cutoff survives re-adds.
  cutoff := clock_timestamp();
  insert into public.projects (org_id, repo, name, created_by, removed_at, deleted_before)
    values (p_org, repository, left(split_part(repository, '/', -1), 200), null, cutoff, cutoff);
end;
$$;

create function public.delete_team_project(p_org uuid, p_project uuid)
returns void language sql security invoker set search_path = '' as $$
  select void_access.delete_team_project(p_org, p_project);
$$;
revoke all on function public.delete_team_project(uuid,uuid), void_access.delete_team_project(uuid,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.delete_team_project(uuid,uuid), void_access.delete_team_project(uuid,uuid)
  to authenticated;
