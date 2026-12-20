-- New profiles accept teammate messages. Preserve existing preferences and outstanding requests.
alter table public.profiles alter column teammate_messages set default 'immediate';
