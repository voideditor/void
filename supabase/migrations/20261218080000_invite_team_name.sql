-- Before sign-in, a current invite link can show the team's name. Keep
-- acceptance separate and match its token normalization and input bound.
create function void_access.invite_team_name(token text) returns text
language sql stable strict security definer set search_path = '' as $$
  select o.name from public.org_invites i join public.orgs o on o.id = i.org_id
  where i.token = case when octet_length($1) <= 128 then lower(btrim($1)) end
    and i.token collate "C" ~ '^[0-9a-f]{32}$';
$$;

create function public.invite_team_name(token text) returns text
language sql stable strict security invoker set search_path = '' as $$
  select void_access.invite_team_name($1);
$$;
revoke all on function public.invite_team_name(text), void_access.invite_team_name(text)
  from public, anon, authenticated, service_role;
grant execute on function public.invite_team_name(text), void_access.invite_team_name(text) to anon, authenticated;

notify pgrst, 'reload schema';
