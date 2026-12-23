import { store } from "./data";
import type { Handlers } from "./ipc";
import { loadState, stated } from "./state";

/**
 * The user's groups (labels: shared/labels.ts, in labels.json) and each session's: the list saved whole, a group deleted
 * taken off its sessions too (archived ones as well); sessions put in one, or in none.
 */
export const labelHandlers = {
  setLabels: async (labels) => {
    await store.saveLabels(labels);
    const kept = new Set(labels.map((l) => l.id));
    const left = (await store.threads()).filter((t) => t.labelId !== undefined && !kept.has(t.labelId));
    await Promise.all(
      left.map((t) =>
        store.update(t.id, (thread) => {
          delete thread.labelId;
        }),
      ),
    );
    return loadState();
  },
  setThreadLabel: (threadIds, labelId) =>
    stated(Promise.all(threadIds.map((id) => store.update(id, (thread) => (labelId ? void (thread.labelId = labelId) : delete thread.labelId))))),
} satisfies Partial<Handlers>;
