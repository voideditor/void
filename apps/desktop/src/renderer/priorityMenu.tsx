import { PRIORITIES, type Priority, type Recurring, type RepoReviewer, type ThreadInfo } from "../shared/types";
import { api } from "./api";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { removeRecurring, updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { watchMove } from "./moved";
import { ScheduleDraft } from "./Schedule";
import { showError } from "./ui/ErrorPopups";

/** Its priority, set at once, then saved; never watched for a move (moved.ts): a priority doesn't move a row. */
function setPriority(threadId: string, priority: Priority | null) {
  const set = (t: ThreadInfo): ThreadInfo => {
    const { priority: _, ...rest } = t;
    return priority ? { ...rest, priority } : rest;
  };
  void updateState(
    () => api.setPriority(threadId, priority),
    (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? set(t) : t)) }),
  ).catch((err: unknown) => showError("Couldn’t set the priority", err));
}

function setBotPriority(id: string, priority: Priority | null) {
  const set = (r: RepoReviewer): RepoReviewer => {
    const { priority: _, ...rest } = r;
    return priority ? { ...rest, priority } : rest;
  };
  void updateState(
    () => api.setRepoReviewerPriority(id, priority),
    (s) => ({ ...s, repoReviewers: s.repoReviewers.map((r) => (r.id === id ? set(r) : r)) }),
  ).catch((err: unknown) => showError("Couldn’t set the priority", err));
}

/** Each priority, the one picked checked; picked, `set`. Linear's keys: 0 none, 1 urgent to 4 low. */
const priorityEntries = (picked: Priority | null, set: (priority: Priority | null) => void): MenuEntry[] =>
  [null, ...PRIORITIES].map((p, i) => ({ label: p ? PRIORITY_LABEL[p] : "No priority", key: String(i), icon: <PriorityIcon priority={p ?? undefined} />, checked: picked === p, run: () => set(p) }));

/** A task's priority menu, as its row and its title bar have it: each priority, its own checked; picked, set at once, then saved. */
export const priorityMenu = (chat: ThreadInfo): MenuEntry[] => priorityEntries(chat.priority ?? null, (p) => setPriority(chat.id, p));

/** A bot's, as a task's is (its row on the board). */
export const botPriorityMenu = (bot: RepoReviewer): MenuEntry[] => priorityEntries(bot.priority ?? null, (p) => setBotPriority(bot.id, p));

/** Edit an existing schedule or choose Never to stop it and keep the task. */
export const repeatMenu = (threadId: string, repeats: Recurring): MenuEntry[] => [
  {
    id: "schedule",
    panel: (
      <ScheduleDraft
        schedule={repeats}
        onSave={(schedule) => {
          watchMove(threadId);
          if (!schedule) return removeRecurring(repeats.id);
          void updateState(
            () => api.repeatTask(threadId, schedule),
            (s) => ({ ...s, recurring: s.recurring.map((r) => (r.id === repeats.id ? { ...r, ...schedule } : r)) }),
          ).catch((err: unknown) => showError("Couldn’t change when the session repeats", err));
        }}
      />
    ),
  },
];
