-- Serialize creation of the very first link with removing a member, even when
-- there is no invitation row yet. Invalidate by deleting the old token so an
-- owner can revoke access even with zero writes left. A new link is made on demand.
create or replace function void_access.invite_link(org uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  link text;
begin
  perform 1 from public.orgs o where o.id = org and void_access.is_org_member(org) for no key update;
  if not found or not void_access.is_org_member(org) then
    raise exception 'You’re not in that team.' using errcode = '42501';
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

create or replace function void_access.remove_member(org uuid, person uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.orgs o where o.id = org and void_access.is_org_owner(org) for no key update;
  if not found or not void_access.is_org_owner(org) then
    raise exception 'Only the team’s owners can remove people from it.' using errcode = '42501';
  end if;
  if person = auth.uid() then raise exception 'You can’t remove yourself. Leave the team instead.'; end if;
  delete from public.org_invites i where i.org_id = org;
  delete from public.org_members m where m.org_id = org and m.user_id = person;
end;
$$;
