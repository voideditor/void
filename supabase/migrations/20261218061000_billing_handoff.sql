-- Open the selected team's upgrade page from the signed-in desktop. Neither
-- the one-time code nor the restricted browser cookie is stored in plaintext.
create table void_plan_private.billing_links (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  org_id uuid not null,
  payer_id uuid not null,
  redeemed boolean not null default false,
  expires_at timestamptz not null default clock_timestamp() + interval '90 seconds',
  foreign key (org_id, payer_id) references public.org_members(org_id, user_id) on delete cascade
);
create index billing_links_expiry on void_plan_private.billing_links(expires_at);
create index billing_links_owner on void_plan_private.billing_links(org_id, payer_id);
alter table void_plan_private.billing_links enable row level security;
revoke all on void_plan_private.billing_links from public, anon, authenticated, service_role;

create function public.billing_issue_link(p_user uuid, p_org uuid, p_digest text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select from public.org_members where org_id = p_org and user_id = p_user and role = 'owner') then
    raise insufficient_privilege using message = 'Only a team owner can manage billing.';
  end if;
  if exists (select from public.team_subscriptions where org_id = p_org)
    or exists (select from void_plan_private.team_billing
      where org_id = p_org and (payer_id <> p_user or status <> 'checkout')) then
    raise sqlstate 'PT409' using message = 'Billing changed. Reopen Manage billing in Void.';
  end if;
  delete from void_plan_private.billing_links where expires_at <= now();
  insert into void_plan_private.billing_links (digest, org_id, payer_id) values (p_digest, p_org, p_user);
end;
$$;

-- The exchange replaces the digest atomically. Two browsers cannot redeem
-- the same link. Reading the new cookie never extends its lifetime.
create function public.billing_link(p_digest text, p_exchange_for text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ticket void_plan_private.billing_links;
begin
  if p_exchange_for is not null then
    update void_plan_private.billing_links set digest = p_exchange_for, redeemed = true,
      expires_at = clock_timestamp() + interval '10 minutes'
    where digest = p_digest and not redeemed and expires_at > clock_timestamp()
    returning * into ticket;
  else
    select * into ticket from void_plan_private.billing_links
      where digest = p_digest and redeemed and expires_at > clock_timestamp();
  end if;
  if ticket.org_id is null or not exists (select from public.org_members
      where org_id = ticket.org_id and user_id = ticket.payer_id and role = 'owner') then
    return null;
  end if;
  return jsonb_build_object('org_id', ticket.org_id, 'payer_id', ticket.payer_id);
end;
$$;

revoke all on function public.billing_issue_link(uuid,uuid,text), public.billing_link(text,text)
  from public, anon, authenticated;
grant execute on function public.billing_issue_link(uuid,uuid,text), public.billing_link(text,text) to service_role;
notify pgrst, 'reload schema';
