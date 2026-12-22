import type { Recurring } from "../shared/types";
import { api } from "./api";
import { removeRecurring, updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { watchMove } from "./moved";
import { ScheduleDraft } from "./Schedule";
import { showError } from "./ui/ErrorPopups";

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
