-- Run as the migration role in a disposable local database. All fixtures roll back.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  peer_id uuid := gen_random_uuid();
  guest_id uuid := gen_random_uuid();
  team uuid;
  link text;
  replacement text;
  invalid text;
  state jsonb;
begin
  if exists (select from pg_proc p where p.oid in
      ('public.invite_team_name(text)'::regprocedure, 'void_access.invite_team_name(text)'::regprocedure)
      and (p.prosecdef <> (p.pronamespace = 'void_access'::regnamespace)
        or p.provolatile <> 's' or p.proretset or p.prorettype <> 'text'::regtype
        or not coalesce('search_path=""' = any(p.proconfig),false)
        or not has_function_privilege('anon',p.oid,'execute')
        or not has_function_privilege('authenticated',p.oid,'execute')
        or has_function_privilege('service_role',p.oid,'execute')))
    or has_table_privilege('anon','public.orgs','select')
    or has_table_privilege('anon','public.org_invites','select')
    or has_table_privilege('authenticated','public.org_invites','select')
    or has_function_privilege('anon','public.accept_invite(text)','execute') then
    raise exception 'Unexpected invite preview access'; end if;

  insert into auth.users (id) values (owner_id),(peer_id),(guest_id);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  team := public.create_team('Design');
  perform public.set_team_sharing(team, true);
  link := public.invite_link(team);
  perform set_config('request.jwt.claim.sub','',true);
  set local role anon;
  if public.invite_team_name(token => link) is distinct from 'Design'
    or public.invite_team_name('  ' || upper(link) || '  ') is distinct from 'Design' then
    raise exception 'Valid invite did not show the team'; end if;
  foreach invalid in array array[null,'',' ',left(link,31),link || '0',repeat(' ',97) || link,
      repeat('z',32),team::text,replace(gen_random_uuid()::text,'-','')] loop
    if public.invite_team_name(invalid) is not null then raise exception 'Invalid invite returned a team'; end if;
  end loop;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.rename_org(team,'Research & Design');
  perform set_config('request.jwt.claim.sub',guest_id::text,true);
  if public.invite_team_name(link) is distinct from 'Research & Design'
    or exists (select from public.orgs where id = team) then
    raise exception 'Guest saw stale data or gained access'; end if;
  reset role;
  if (select count(*) from public.org_members where org_id = team) <> 1
    or exists (select from void_plan_private.team_trials where org_id = team)
    or exists (select from void_plan_private.team_billing where org_id = team)
    or exists (select from void_access.usage_windows where subject = guest_id) then
    raise exception 'Preview changed membership, billing or usage'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  replacement := public.reset_invite(team);
  perform set_config('request.jwt.claim.sub','',true);
  set local role anon;
  if public.invite_team_name(link) is not null
    or public.invite_team_name(replacement) is distinct from 'Research & Design' then
    raise exception 'Reset did not immediately replace the link'; end if;

  -- Previewing a paid team with two members must not request a paid seat.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',peer_id::text,true);
  perform public.accept_invite(replacement);
  set local role service_role;
  state := public.billing_checkout(team,owner_id);
  if not public.billing_apply(team,(state->>'attempt_id')::uuid,0,'cs_invite','cus_invite','sub_invite','active',1) then
    raise exception 'Could not set up paid team'; end if;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',guest_id::text,true);
  if public.invite_team_name(replacement) is distinct from 'Research & Design' then
    raise exception 'Missing paid team preview'; end if;
  reset role;
  if (select count(*) from public.org_members where org_id = team) <> 2
    or exists (select from void_plan_private.team_requests where org_id = team)
    or exists (select from void_plan_private.team_trials where org_id = team and started_at is not null) then
    raise exception 'Preview joined, requested a seat or started a trial'; end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.remove_member(team,peer_id);
  if public.invite_team_name(replacement) is not null then raise exception 'Revoked link still usable'; end if;
  reset role;
  if exists (select from public.org_invites where org_id = team) then raise exception 'Lookup created an invite'; end if;

  -- The table's token column is plain text. Reject malformed stored values too.
  insert into public.org_invites(org_id, token, created_by) values (team,repeat('g',32),owner_id);
  set local role anon;
  if public.invite_team_name(repeat('g',32)) is not null then raise exception 'Malformed stored token worked'; end if;
end;
$$;
select 'Invite team name passed' as result;
rollback;
