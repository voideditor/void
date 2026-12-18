-- Where tasks are on their boards, as the team dragged them: a fractional index (fractional-indexing's keys, compared as
-- text); null, not dragged yet. Any member of a task's team sets it (set_task_ranks), whoever made the task; nothing else
-- does (the app's upserts are granted only the columns they send), and setting it alone doesn't make the task look changed.

alter table public.tasks add column rank text;

create function public.set_task_ranks(ranks jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.tasks t set rank = r.rank
    from jsonb_to_recordset(ranks) as r(id uuid, rank text)
    where t.id = r.id and t.deleted_at is null and public.is_org_member(t.org_id) and char_length(r.rank) between 1 and 200;
end;
$$;

revoke execute on function public.set_task_ranks(jsonb) from public, anon;
grant execute on function public.set_task_ranks(jsonb) to authenticated;

-- A task's updated_at: when what it is changes, not where it's ranked.
create function public.touch_task_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin
  if (to_jsonb(new) - 'rank' - 'updated_at') is distinct from (to_jsonb(old) - 'rank' - 'updated_at') then
    new.updated_at := now();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;

drop trigger tasks_updated_at on public.tasks;
create trigger tasks_updated_at before update on public.tasks for each row execute function public.touch_task_updated_at();
