begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  guest uuid := gen_random_uuid();
  team uuid;
  code text := repeat('a',64);
  cookie text := repeat('b',64);
  expected jsonb;
begin
  insert into auth.users (id) values (owner_id), (guest);
  select id into strict team from public.orgs where created_by = owner_id;
  expected := jsonb_build_object('org_id',team,'payer_id',owner_id);
  if has_function_privilege('authenticated','public.billing_issue_link(uuid,uuid,text)','execute')
    or has_function_privilege('authenticated','public.billing_link(text,text)','execute')
    or has_function_privilege('anon','public.billing_link(text,text)','execute')
    or has_table_privilege('authenticated','void_plan_private.billing_links','select,insert,update,delete') then
    raise exception 'Unexpected direct access to billing links'; end if;
  set local role service_role;
  begin
    perform public.billing_issue_link(guest,team,code);
    raise exception 'Guest was able to issue a link';
  exception when insufficient_privilege then null; end;
  perform public.billing_issue_link(owner_id,team,code);
  if public.billing_link(code) is not null then raise exception 'A code worked as a cookie'; end if;
  if public.billing_link(code, cookie) is distinct from expected then raise exception 'Invalid redemption'; end if;
  if public.billing_link(code, repeat('c',64)) is not null or public.billing_link(cookie, code) is not null then
    raise exception 'Replayed link'; end if;
  if public.billing_link(cookie) is distinct from expected then raise exception 'Missing access'; end if;
  perform public.billing_issue_link(owner_id,team,code);
  reset role;
  update void_plan_private.billing_links set expires_at = now() - interval '1 second' where org_id = team;
  set local role service_role;
  if public.billing_link(code, repeat('d',64)) is not null or public.billing_link(cookie) is not null then
    raise exception 'Expired access'; end if;
  insert into public.team_subscriptions values (team, owner_id);
  begin
    perform public.billing_issue_link(owner_id,team,code);
    raise exception 'Paid teams should use the portal';
  exception when sqlstate 'PT409' then null; end;
end;
$$;
select 'Billing handoff passed' as result;
rollback;
