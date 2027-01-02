-- Run on a disposable local database. Never sends email.
begin;
do $$
declare
  recipient uuid := gen_random_uuid();
  network uuid := gen_random_uuid();
  counter record;
  previous bigint;
  retry text;
begin
  if has_function_privilege('anon','public.reserve_download_email(uuid,uuid)','execute')
    or has_function_privilege('authenticated','public.reserve_download_email(uuid,uuid)','execute')
    or has_function_privilege('anon','void_private.reserve_download_email(uuid,uuid)','execute')
    or has_function_privilege('authenticated','void_private.reserve_download_email(uuid,uuid)','execute')
    or has_table_privilege('service_role','void_private.usage_windows','select,insert,update,delete')
    or not (select relrowsecurity from pg_class where oid = 'void_private.usage_windows'::regclass)
  then raise exception 'Unexpected download email privileges'; end if;

  delete from void_private.usage_windows where scope like 'download email %';
  set local role service_role;
  begin
    perform public.reserve_download_email(recipient,null);
    raise exception 'Missing network key accepted';
  exception when invalid_parameter_value then null; end;
  perform public.reserve_download_email(recipient,network);
  reset role;
  if (select count(*) from void_private.usage_windows where scope like 'download email %' and writes = 1) <> 6 then
    raise exception 'First request must reserve each counter once';
  end if;

  -- Put each budget one send below its own limit with all others reset.
  for counter in select * from (values
    ('download email recipient hourly', 3), ('download email recipient daily', 5),
    ('download email network hourly', 10), ('download email network daily', 40),
    ('download email site hourly', 200), ('download email site daily', 1000)
  ) as limits(budget, cap)
  loop
    update void_private.usage_windows set writes = case when scope = counter.budget then counter.cap - 1 else 0 end
      where scope like 'download email %';
    set local role service_role;
    perform public.reserve_download_email(recipient,network);
    begin
      perform public.reserve_download_email(recipient,network);
      raise exception 'Exceeded %', counter.budget;
    exception when sqlstate 'PT429' then
      get stacked diagnostics retry = pg_exception_detail;
      if position(counter.budget in sqlerrm) = 0 or coalesce(retry::int, 0) not between 1 and 86400 then
        raise exception 'Invalid rate limit error for %', counter.budget;
      end if;
    end;
    reset role;
    select sum(writes) into previous from void_private.usage_windows where scope like 'download email %';
    if previous <> counter.cap + 5 then raise exception 'Rejected request consumed another budget'; end if;
  end loop;

  -- Expired mail limits disappear without deleting unrelated app counters.
  update void_private.usage_windows set started = started - interval '2 days' where scope like 'download email %';
  insert into void_private.usage_windows values (recipient,'hourly write',now() - interval '2 days',1,0);
  set local role service_role;
  perform public.reserve_download_email(gen_random_uuid(),gen_random_uuid());
  reset role;
  if exists (select from void_private.usage_windows where scope like 'download email %'
      and (subject in (recipient,network) or writes <> 1))
    or not exists (select from void_private.usage_windows where subject = recipient and scope = 'hourly write')
  then raise exception 'Unexpected mail counter retention'; end if;
end;
$$;
select 'Download email limits passed' as result;
rollback;
