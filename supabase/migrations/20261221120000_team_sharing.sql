-- Team sharing, its owners' call for the whole team (docs/design.md, Sharing; the user's call, Dec 21: "Who decides ...
-- yes this sounds good"). On, its members' sessions, memories and skills go up to it, and joining it is the yes. Off (local
-- only), nothing of the team's work goes up: the server refuses it, so an older copy of the app that decides by itself can't
-- upload either, and nobody new joins. Taking one's own sessions down stays allowed. A new team starts off; an owner turns it
-- on as they invite someone (the Share dialog) or in Settings › Team.
set local lock_timeout = '2s';

alter table public.orgs add column sharing boolean not null default false;

-- Teams already sharing stay on: a session or project on one, or a second member, means someone shared with it already.
update public.orgs o set sharing = true
where exists (select from public.tasks t where t.org_id = o.id)
  or exists (select from public.projects p where p.org_id = o.id)
  or (select count(*) from public.org_members m where m.org_id = o.id) > 1;

-- Whether a team shares, read past row security: by the team, a session, a chat or a project.
create function void_access.team_shares(org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select o.sharing from public.orgs o where o.id = org), false)
$$;
create function void_access.task_team_shares(task uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select o.sharing from public.tasks t join public.orgs o on o.id = t.org_id where t.id = task), false)
$$;
create function void_access.chat_team_shares(chat uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select o.sharing from public.task_chats c join public.tasks t on t.id = c.task_id
    join public.orgs o on o.id = t.org_id where c.id = chat), false)
$$;
create function void_access.project_team_shares(project uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select o.sharing from public.projects p join public.orgs o on o.id = p.org_id where p.id = project), false)
$$;
revoke all on function void_access.team_shares(uuid), void_access.task_team_shares(uuid), void_access.chat_team_shares(uuid),
  void_access.project_team_shares(uuid) from public, anon, authenticated, service_role;
grant execute on function void_access.team_shares(uuid), void_access.task_team_shares(uuid), void_access.chat_team_shares(uuid),
  void_access.project_team_shares(uuid) to authenticated, service_role;

-- Its owners turn it on or off, under the team lock lock_invite takes.
create function void_access.set_team_sharing(org uuid, sharing boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.orgs o where o.id = org and void_access.is_org_owner(org) for no key update;
  if not found or not void_access.is_org_owner(org) then
    raise exception 'Only the team’s owners can turn team sharing on or off.' using errcode = '42501';
  end if;
  update public.orgs o set sharing = set_team_sharing.sharing where o.id = org;
  return set_team_sharing.sharing;
end;
$$;
revoke all on function void_access.set_team_sharing(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function void_access.set_team_sharing(uuid, boolean) to authenticated;

create function public.set_team_sharing(org uuid, sharing boolean) returns boolean
language sql volatile security invoker set search_path = '' as $$ select void_access.set_team_sharing($1, $2) $$;
revoke all on function public.set_team_sharing(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_team_sharing(uuid, boolean) to authenticated;

-- Nothing goes up to a team that doesn't share. Restrictive, so every existing check still applies; deletes aren't limited,
-- so a computer can still take its own sessions down.
create policy "Tasks: only while the team shares, to add" on public.tasks
  as restrictive for insert to authenticated with check (void_access.team_shares(org_id));
create policy "Tasks: only while the team shares, to change" on public.tasks
  as restrictive for update to authenticated using (void_access.team_shares(org_id)) with check (void_access.team_shares(org_id));
create policy "Task chats: only while the team shares, to add" on public.task_chats
  as restrictive for insert to authenticated with check (void_access.task_team_shares(task_id));
create policy "Task chats: only while the team shares, to change" on public.task_chats
  as restrictive for update to authenticated using (void_access.task_team_shares(task_id)) with check (void_access.task_team_shares(task_id));
create policy "Messages: only while the team shares, to add" on public.messages
  as restrictive for insert to authenticated with check (void_access.chat_team_shares(chat_id));
create policy "Messages: only while the team shares, to change" on public.messages
  as restrictive for update to authenticated using (void_access.chat_team_shares(chat_id)) with check (void_access.chat_team_shares(chat_id));
create policy "Projects: only while the team shares, to add" on public.projects
  as restrictive for insert to authenticated with check (void_access.team_shares(org_id));
create policy "Memories: only while the team shares, to add" on public.memories
  as restrictive for insert to authenticated with check (void_access.project_team_shares(project_id));
create policy "Memories: only while the team shares, to change" on public.memories
  as restrictive for update to authenticated using (void_access.project_team_shares(project_id)) with check (void_access.project_team_shares(project_id));
create policy "Skills: only while the team shares, to add" on public.skills
  as restrictive for insert to authenticated with check (void_access.project_team_shares(project_id));
create policy "Skills: only while the team shares, to change" on public.skills
  as restrictive for update to authenticated using (void_access.project_team_shares(project_id)) with check (void_access.project_team_shares(project_id));
create policy "PR bots: only while the team shares, to add" on public.pr_bots
  as restrictive for insert to authenticated with check (void_access.team_shares(org_id));
create policy "PR bots: only while the team shares, to change" on public.pr_bots
  as restrictive for update to authenticated using (void_access.team_shares(org_id)) with check (void_access.team_shares(org_id));

-- What goes up through functions that skip row security: a teammate's message, and a project key's new value (removing a
-- key, which changes no value, stays allowed).
create function void_access.refuse_unshared() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not void_access.team_shares(new.org_id) then
    raise exception 'Team sharing is off for this team. Its owners can turn it on.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create function void_access.refuse_unshared_key() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.vault_id is not distinct from old.vault_id then return new; end if;
  end if;
  if not void_access.team_shares(new.org_id) then
    raise exception 'Team sharing is off for this team. Its owners can turn it on.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function void_access.refuse_unshared(), void_access.refuse_unshared_key() from public, anon, authenticated, service_role;
create trigger only_while_shared before insert on public.chat_inbox for each row execute function void_access.refuse_unshared();
create trigger only_while_shared before insert or update on void_access.project_keys for each row execute function void_access.refuse_unshared_key();

-- No invite link while it doesn't share: inviting someone is when it's turned on.
create or replace function void_access.invite_link(org uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  link text;
begin
  perform 1 from public.orgs o where o.id = org and void_access.is_org_member(org) for no key update;
  if not found or not void_access.is_org_member(org) then
    raise exception 'You’re not in that team.' using errcode = '42501';
  end if;
  if not void_access.team_shares(org) then
    raise exception 'Turn on team sharing before inviting anyone.' using errcode = '42501';
  end if;
  select i.token into link from public.org_invites i where i.org_id = org for share;
  if not found then
    insert into public.org_invites (org_id, token, created_by)
      values (org, encode(extensions.gen_random_bytes(16), 'hex'), auth.uid())
      on conflict (org_id) do nothing;
    select i.token into link from public.org_invites i where i.org_id = org for share;
  end if;
  return link;
end;
$$;

-- A link to a team that doesn't share shows no team before sign-in, as a locked one doesn't: the join page says it's unavailable.
create or replace function void_access.invite_team_name(token text) returns text
language sql stable strict security definer set search_path = '' as $$
  select o.name from public.org_invites i join public.orgs o on o.id = i.org_id
  where i.token = case when octet_length($1) <= 128 then lower(btrim($1)) end
    and i.token collate "C" ~ '^[0-9a-f]{32}$'
    and not o.invite_locked
    and o.sharing;
$$;

-- As 20261221001800_lock_invite_links.sql, refusing anyone new while the team doesn't share.
create or replace function void_access.accept_invite(token text) returns table (org_id uuid, org_name text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  joining uuid;
  me uuid := auth.uid();
  state void_plan_private.billing_state;
begin
  if me is null then raise insufficient_privilege using message = 'Sign in to join a team.'; end if;
  if octet_length(token) <= 128 then
    select i.org_id into joining from public.org_invites i where i.token = lower(btrim(accept_invite.token));
  end if;
  if joining is null then raise exception 'That invite link is invalid or has been reset. Ask for a new one.'; end if;
  perform void_plan_private.lock_billing(joining);
  perform 1 from public.org_invites i where i.org_id = joining and i.token = lower(btrim(accept_invite.token)) for update;
  if not found then raise exception 'That invite link is invalid or has been reset. Ask for a new one.'; end if;

  if not exists (select from public.org_members m where m.org_id = joining and m.user_id = me) then
    if (select o.invite_locked from public.orgs o where o.id = joining) then
      raise exception 'That invite link is locked. Ask the team to unlock it.';
    end if;
    if not void_access.team_shares(joining) then
      raise exception 'That team isn’t sharing right now. Ask its owners to turn on team sharing.';
    end if;
    select * into state from void_plan_private.billing_state b where b.org_id = joining;
    if found then
      if state.status = 'checkout' then
        raise sqlstate 'PT409' using message = 'The team is checking out. Try this link again after checkout.';
      end if;
      insert into void_plan_private.team_requests (org_id, user_id) values (joining, me) on conflict do nothing;
      -- The eventual membership insert runs under the service role, without
      -- the user's JWT. Account for it now, once per distinct request.
      if found then perform void_access.charge(me,'daily org_members creation','day',1,0,50,0); end if;
      return;
    end if;
    insert into public.org_members (org_id,user_id,role) values (joining,me,'member') on conflict do nothing;
  end if;
  return query select o.id, o.name from public.orgs o where o.id = joining;
end;
$$;

-- As 20261218030332_pr_review_budgets.sql, for teams that share alone: the cloud review bots read a pull request's diff on
-- Void's servers, so a team that doesn't share gets no reviews from them.
create or replace function public.pr_bots_for(repo text, author_github_id bigint)
returns table (bot_id uuid, project_id uuid, name text, color text, charged_to uuid, readers text[], reader_ids bigint[])
language sql stable security definer set search_path = '' as $$
  select b.id, b.project_id, b.name, b.color, a.id,
    array[c.github_login, e.github_login], array[c.github_id, e.github_id]
  from public.profiles a
  join auth.identities ai on ai.user_id = a.id and ai.provider = 'github' and ai.provider_id = a.github_id::text
  join public.org_members m on m.user_id = a.id
  join public.projects p on p.org_id = m.org_id and p.repo = pr_bots_for.repo and p.removed_at is null
  join public.orgs o on o.id = p.org_id and o.sharing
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

notify pgrst, 'reload schema';
