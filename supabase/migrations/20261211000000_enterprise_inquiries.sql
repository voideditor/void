-- Enterprise inquiries: the contact form on void-dispatch.com/enterprise (apps/site/app/enterprise). Anyone can send one,
-- signed in or not, but only through send_enterprise_inquiry(): nobody reads or changes them through the Data API. They're
-- read in Supabase's dashboard (Table Editor › enterprise_inquiries), or with the service role.

create table public.enterprise_inquiries (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 200),
  -- In lowercase.
  email text not null check (char_length(email) <= 320 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null check (char_length(role) between 1 and 200),
  -- Why they're interested, if they said.
  reason text check (reason is null or char_length(reason) between 1 and 5000),
  created_at timestamptz not null default now()
);

create index enterprise_inquiries_email on public.enterprise_inquiries (email, created_at);
create index enterprise_inquiries_created_at on public.enterprise_inquiries (created_at);

alter table public.enterprise_inquiries enable row level security;

revoke all on public.enterprise_inquiries from anon, authenticated;
grant select, insert, update, delete on public.enterprise_inquiries to service_role;

-- One inquiry, from the form: its words trimmed, the email in lowercase, no reason if it's blank. The same email again within
-- the minute (a second click) adds nothing; and no more than 60 come in 10 minutes, so a bot can't flood the table.
create function public.send_enterprise_inquiry(name text, email text, role text, reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  address text := lower(btrim(send_enterprise_inquiry.email));
begin
  if coalesce(btrim(send_enterprise_inquiry.name), '') = '' then
    raise exception 'Enter your name.' using errcode = '22023';
  end if;
  if address is null or address !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'That isn’t an email address.' using errcode = '22023';
  end if;
  if coalesce(btrim(send_enterprise_inquiry.role), '') = '' then
    raise exception 'Enter your role.' using errcode = '22023';
  end if;
  if exists (select 1 from public.enterprise_inquiries i where i.email = address and i.created_at > now() - interval '1 minute') then
    return;
  end if;
  if (select count(*) from public.enterprise_inquiries i where i.created_at > now() - interval '10 minutes') >= 60 then
    raise exception 'Too many requests right now: try again in a few minutes.' using errcode = '22023';
  end if;
  insert into public.enterprise_inquiries (name, email, role, reason)
  values (btrim(send_enterprise_inquiry.name), address, btrim(send_enterprise_inquiry.role), nullif(btrim(send_enterprise_inquiry.reason), ''));
end;
$$;

-- ---- who calls what: anyone, from the site
revoke execute on function public.send_enterprise_inquiry(text, text, text, text) from public;
grant execute on function public.send_enterprise_inquiry(text, text, text, text) to anon, authenticated;
