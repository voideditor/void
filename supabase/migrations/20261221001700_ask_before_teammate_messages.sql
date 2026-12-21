-- New profiles ask before a teammate's message runs their agent again, as 20261218084231_teammate_messages.sql
-- started them. "Teammates can message my AI" (Settings › Team) turns on Allow. Existing choices stay as they are.
alter table public.profiles alter column teammate_messages set default 'ask';
