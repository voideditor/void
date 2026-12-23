import { lookName, LOOKS, sameLook, type Label, type Look } from "../shared/labels";
import type { AppState, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { queryClient, stateKey, updateState } from "./queries";
import { showError } from "./ui/ErrorPopups";

/**
 * The user's groups (labels in the code: shared/labels.ts), one to a look, and each session's, changed at once, then saved.
 * Their picker and a row's tag are GroupMenu.tsx's.
 */

const NO_LABELS: Label[] = [];

/** The labels sessions can be put under, in the order made. */
export const labelsOf = (state: AppState): Label[] => state.labels ?? NO_LABELS;

/** A session's label, if it has one that's still there. */
export const labelOf = (state: AppState, chat: Pick<ThreadInfo, "labelId">): Label | undefined => (chat.labelId ? labelsOf(state).find((l) => l.id === chat.labelId) : undefined);

/** A look's group: the first of that look (two of one, from before a look was a group, both kept), or none yet. */
export const labelFor = (labels: Label[], look: Look): Label | undefined => labels.find((l) => sameLook(l, look));

/**
 * The labels as the app has them this moment (one changed a moment ago, not drawn yet, too), or null before it has any: each
 * change made to them, so two one after another (a look picked, then its title typed) never undo each other.
 */
const latest = (): Label[] | null => {
  const state = queryClient.getQueryData<AppState>(stateKey);
  return state ? labelsOf(state) : null;
};

/** The labels as they now are: shown at once, then saved. */
function saveLabels(labels: Label[]) {
  void updateState(
    () => api.setLabels(labels),
    (s) => ({ ...s, labels }),
  ).catch((err: unknown) => showError("Couldn’t save the groups", err));
}

/** These sessions put under `labelId` (null: none): shown at once, then saved. */
export function setLabel(threadIds: string[], labelId: string | null) {
  const ids = new Set(threadIds);
  const set = (t: ThreadInfo): ThreadInfo => {
    if (!ids.has(t.id)) return t;
    const { labelId: _, ...rest } = t;
    return labelId ? { ...rest, labelId } : rest;
  };
  void updateState(
    () => api.setThreadLabel(threadIds, labelId),
    (s) => ({ ...s, threads: s.threads.map(set) }),
  ).catch((err: unknown) => showError("Couldn’t change the group", err));
}

/**
 * A look's group, made (titled `name`, else its look's own name: "Red", "Backlog") and saved after the others if it has none
 * yet: it, to put sessions under.
 */
export function groupOf(look: Look, name = ""): Label {
  const labels = latest() ?? [];
  const had = labelFor(labels, look);
  if (had) return had;
  const label = { id: crypto.randomUUID(), name: name.trim() || lookName(look), color: look.color, icon: look.icon };
  saveLabels([...labels, label]);
  return label;
}

/** A label titled `name` (none, blank), if that's not its title already. */
export function renameLabel(id: string, name: string) {
  const titled = name.trim();
  const labels = latest();
  if (labels?.some((l) => l.id === id && l.name !== titled)) saveLabels(labels.map((l) => (l.id === id ? { ...l, name: titled } : l)));
}

/** The first tag with no title (no group of its own yet, or one untitled), for a title typed with none picked; none, none. */
export function freeTag(labels: Label[]): Look | undefined {
  return LOOKS.find((look) => look.icon === "tag" && !labelFor(labels, look)?.name);
}
