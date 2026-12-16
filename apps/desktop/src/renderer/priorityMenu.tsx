import { NO_PROJECT, PRIORITIES, type AppState, type Priority, type Recurring, type Schedule, type Thread } from "../shared/types";
import { api } from "./api";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { removeRecurring, updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { watchMove } from "./moved";
import { ScheduleDraft } from "./Schedule";
import { showError } from "./ui/ErrorPopups";

function setPriority(threadId: string, priority: Priority | null) {
  watchMove(threadId);
  const set = (t: Thread): Thread => {
    const { priority: _, ...rest } = t;
    return priority ? { ...rest, priority } : rest;
  };
  void updateState(
    () => api.setPriority(threadId, priority),
    (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? set(t) : t)) }),
  ).catch((err: unknown) => showError("Couldn’t set the priority", err));
}

/** A task's priority menu, as its row and its title bar have it: each priority, its own checked; picked, set at once, then saved. */
export const priorityMenu = (chat: Thread): MenuEntry[] =>
  // Linear's keys: 0 none, 1 urgent to 4 low.
  [null, ...PRIORITIES].map((p, i) => ({ label: p ? PRIORITY_LABEL[p] : "No priority", key: String(i), icon: <PriorityIcon priority={p ?? undefined} />, checked: (chat.priority ?? null) === p, run: () => setPriority(chat.id, p) }));

/** Repeating on `schedule`, at once: its recurring task's schedule changed, or one made for it (a placeholder till it's saved). */
function repeating(s: AppState, chat: Thread, schedule: Schedule): AppState {
  if (s.recurring.some((r) => r.id === chat.recurringId)) return { ...s, recurring: s.recurring.map((r) => (r.id === chat.recurringId ? { ...r, ...schedule } : r)) };
  const id = `repeat-${chat.id}`;
  const made = { id, projectId: chat.projectId ?? NO_PROJECT, title: chat.title, text: chat.title, visibility: chat.visibility ?? "shared", ...schedule, nextAt: Date.now() };
  return { ...s, recurring: [...s.recurring, made], threads: s.threads.map((t) => (t.id === chat.id ? { ...t, recurringId: id } : t)) };
}

/**
 * Any task's Repeats, as its row's menu has it: its schedule's fields (Schedule: Never, Hourly, Daily, Weekly, then its days
 * and time, and when it's next asked), changed on Save: on a task that doesn't repeat, it does from then on, in Recurring,
 * asked at its schedule's next time; Never, a task as any then, out of Recurring into its own group. Moved, its row flashes.
 */
export const repeatMenu = (chat: Thread, repeats: Recurring | null): MenuEntry[] => [
  {
    id: "schedule",
    panel: (
      <ScheduleDraft
        schedule={repeats}
        onSave={(schedule) => {
          watchMove(chat.id);
          if (schedule) void updateState(() => api.repeatTask(chat.id, schedule), (s) => repeating(s, chat, schedule)).catch((err: unknown) => showError("Couldn’t change when the task repeats", err));
          else if (repeats) removeRecurring(repeats.id);
        }}
      />
    ),
  },
];
