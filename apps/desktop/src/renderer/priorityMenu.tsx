import { NO_PROJECT, PRIORITIES, type AppState, type Every, type Priority, type Thread } from "../shared/types";
import { api } from "./api";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { removeRecurring, updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { showError } from "./ui/ErrorPopups";

function setPriority(threadId: string, priority: Priority | null) {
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

const REPEATS: [Every, string][] = [["hour", "Every hour"], ["day", "Every day"], ["week", "Every week"]];

/** Repeating every `every`, at once: its recurring task's interval changed, or one made for it (a placeholder till it's saved). */
function repeating(s: AppState, chat: Thread, every: Every): AppState {
  if (s.recurring.some((r) => r.id === chat.recurringId)) return { ...s, recurring: s.recurring.map((r) => (r.id === chat.recurringId ? { ...r, every } : r)) };
  const id = `repeat-${chat.id}`;
  const made = { id, projectId: chat.projectId ?? NO_PROJECT, title: chat.title, text: chat.title, visibility: chat.visibility ?? "shared", every, nextAt: Date.now() };
  return { ...s, recurring: [...s.recurring, made], threads: s.threads.map((t) => (t.id === chat.id ? { ...t, recurringId: id } : t)) };
}

/**
 * Any task's Repeats, as its row's menu has it: how often it's asked again (the one it has picked out; Never, if it doesn't
 * repeat), changed at once, next a period of it from now: picked on a task that doesn't repeat, it does from then on, in
 * Recurring; Never, a task as any then, out of Recurring into its own group.
 */
export const repeatMenu = (chat: Thread, every: Every | null): MenuEntry[] => [
  ...REPEATS.map(([value, label]): MenuEntry => ({
    label,
    checked: every === value,
    run: () =>
      void updateState(() => api.repeatTask(chat.id, value), (s) => repeating(s, chat, value)).catch((err: unknown) => showError("Couldn’t change how often it runs", err)),
  })),
  "separator",
  { label: "Never", checked: every === null, run: () => (every && chat.recurringId ? removeRecurring(chat.recurringId) : undefined) },
];
