-- New profiles let their agents message teammates without asking first: "My AI can message teammates" (Settings › Team)
-- starts on Allow. "Teammates can message my AI" still starts on Ask. Existing choices stay as they are.
set local lock_timeout = '2s';
alter table public.profiles alter column outgoing_agent_messages set default 'immediate';
