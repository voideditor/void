-- Apply with team_plans. Successful reservations count as writes, including on
-- paid and solo teams. A retry of an already accepted message inserts no row.
alter table void_plan_private.team_sends enable row level security;
create index team_sends_sender on void_plan_private.team_sends(sender_id);
create trigger meter_inserts after insert on void_plan_private.team_sends
  referencing new table as changed_rows for each statement execute function void_access.meter_changes();

-- On a clean replay, database_guardrails already moved the plan-aware create_team
-- behind an invoker RPC. Also support installing team_plans after the live guards.
do $$
begin
  if (select prosecdef from pg_proc where oid = 'public.create_team(text)'::regprocedure) then
    alter function public.create_team(text) set schema void_plan_private;
    revoke all on function void_access.create_team(text) from public, anon, authenticated, service_role;
    revoke all on function void_plan_private.create_team(text) from public, anon, service_role;
    grant execute on function void_plan_private.create_team(text) to authenticated;
    create function public.create_team(name text) returns uuid
      language sql security invoker set search_path = '' as 'select void_plan_private.create_team($1)';
    revoke all on function public.create_team(text) from public, anon, service_role;
    grant execute on function public.create_team(text) to authenticated;
  end if;
end;
$$;
notify pgrst, 'reload schema';
