import { PRIORITIES, type Priority, type Thread } from "../shared/types";
import { api } from "./api";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { updateState } from "./queries";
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
  ).catch((err: unknown) => showError("Couldn’t set its priority", err));
}

/** A task's priority menu, as its row and its title bar have it: each priority, its own checked; picked, set at once, then saved. */
export const priorityMenu = (chat: Thread): MenuEntry[] =>
  // Linear's keys: 0 none, 1 urgent to 4 low.
  [null, ...PRIORITIES].map((p, i) => ({ label: p ? PRIORITY_LABEL[p] : "No priority", key: String(i), icon: <PriorityIcon priority={p ?? undefined} />, checked: (chat.priority ?? null) === p, run: () => setPriority(chat.id, p) }));
