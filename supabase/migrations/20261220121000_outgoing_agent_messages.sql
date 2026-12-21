-- Ask before an agent messages a teammate. Incoming requests still use teammate_messages.
set local lock_timeout = '2s';
alter table public.profiles add column outgoing_agent_messages text not null default 'ask'
  check (outgoing_agent_messages in ('ask', 'immediate'));
grant update (outgoing_agent_messages) on public.profiles to authenticated;

notify pgrst, 'reload schema';
