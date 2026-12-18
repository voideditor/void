-- A team deleted by one of its owners (Settings › Team's Delete team…): gone for everyone, with its members, its invite
-- link, its projects and their shared tasks, chats, messages and PR bots, each of which cascades from it. Not the
-- account's only team: every account has one (a new account's own, "<first name>’s team").
create function public.delete_org(org uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_org_owner(org) then
    raise exception 'Only the team’s owners can delete it.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.org_members m where m.user_id = (select auth.uid()) and m.org_id <> org) then
    raise exception 'It’s your only team, so you can’t delete it.';
  end if;
  delete from public.orgs o where o.id = org;
end;
$$;

revoke execute on function public.delete_org(uuid) from public, anon;
grant execute on function public.delete_org(uuid) to authenticated;
