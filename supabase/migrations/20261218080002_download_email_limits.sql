-- Only the website service can reserve a send. Both arguments are opaque,
-- domain-separated HMACs computed on the server, never emails or IP addresses.
create index download_email_expiry on void_access.usage_windows (started)
  where scope like 'download email %';

create function void_access.reserve_download_email(p_recipient uuid, p_network uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  site constant uuid := '00000000-0000-0000-0000-000000000000';
begin
  if p_recipient is null or p_network is null then
    raise invalid_parameter_value using message = 'Missing download email limit key.';
  end if;

  -- Lock the site counter first across all servers. A PT429 from any check
  -- rolls back this entire reservation, including counters charged earlier.
  perform void_access.charge(site, 'download email site daily', 'day', 1, 0, 1000, 0);
  perform void_access.charge(site, 'download email site hourly', 'hour', 1, 0, 200, 0);
  perform void_access.charge(p_network, 'download email network daily', 'day', 1, 0, 40, 0);
  perform void_access.charge(p_network, 'download email network hourly', 'hour', 1, 0, 10, 0);
  perform void_access.charge(p_recipient, 'download email recipient daily', 'day', 1, 0, 5, 0);
  perform void_access.charge(p_recipient, 'download email recipient hourly', 'hour', 1, 0, 3, 0);

  -- Retire yesterday's pseudonyms on the next reservation.
  delete from void_access.usage_windows
    where scope like 'download email %' and started < date_trunc('day', statement_timestamp(), 'UTC');
end;
$$;

create function public.reserve_download_email(p_recipient uuid, p_network uuid) returns void
language sql security invoker set search_path = '' as $$
  select void_access.reserve_download_email(p_recipient, p_network);
$$;

revoke all on function void_access.reserve_download_email(uuid,uuid), public.reserve_download_email(uuid,uuid)
  from public, anon, authenticated;
grant execute on function void_access.reserve_download_email(uuid,uuid), public.reserve_download_email(uuid,uuid)
  to service_role;
notify pgrst, 'reload schema';
