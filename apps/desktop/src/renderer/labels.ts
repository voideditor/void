import { LABEL_COLORS, type Label, type Look } from "../shared/labels";
import type { AppState, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { queryClient, stateKey, updateState } from "./queries";
import { showError } from "./ui/ErrorPopups";

/**
 * The user's groups (labels in the code: shared/labels.ts) and each session's, changed at once, then saved. Their menus, pages and
 * a row's tag are GroupMenu.tsx's.
 */

const NO_LABELS: Label[] = [];

/** The labels sessions can be put under, in the order made. */
export const labelsOf = (state: AppState): Label[] => state.labels ?? NO_LABELS;

/** A session's label, if it has one that's still there. */
export const labelOf = (state: AppState, chat: Pick<ThreadInfo, "labelId">): Label | undefined => (chat.labelId ? labelsOf(state).find((l) => l.id === chat.labelId) : undefined);

/**
 * The labels as the app has them this moment (one changed a moment ago, not drawn yet, too), or null before it has any: each
 * change made to them, so two one after another (a name typed, then a look picked) never undo each other.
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

/** The look a new group starts with: a tag in the first color no tag has yet (gray last), else round again. */
export function nextLook(labels: Label[]): Look {
  const taken = new Set(labels.filter((l) => l.icon === "tag").map((l) => l.color));
  return { icon: "tag", color: LABEL_COLORS.find((c) => !taken.has(c)) ?? LABEL_COLORS[labels.length % LABEL_COLORS.length] ?? "red" };
}

/** A new label named `name`, in `look`, saved after the others; it, to put sessions under it. */
export function makeLabel(name: string, look: Look): Label {
  const label = { id: crypto.randomUUID(), name: name.trim(), ...look };
  const labels = latest();
  if (labels) saveLabels([...labels, label]);
  return label;
}

/** A label given another look (or name). */
export function editLabel(id: string, change: Partial<Omit<Label, "id">>) {
  const labels = latest();
  if (labels) saveLabels(labels.map((l) => (l.id === id ? { ...l, ...change } : l)));
}

/** A label renamed `name`, if that's a name (not blank) and not the one it has. */
export function renameLabel(id: string, name: string) {
  const named = name.trim();
  if (named && latest()?.some((l) => l.id === id && l.name !== named)) editLabel(id, { name: named });
}

/** A group deleted, its sessions left in none: at once, then saved (main takes it off them too). */
export function deleteLabel(id: string) {
  const labels = latest();
  if (!labels) return;
  const rest = labels.filter((l) => l.id !== id);
  const out = (t: ThreadInfo): ThreadInfo => {
    if (t.labelId !== id) return t;
    const { labelId: _, ...without } = t;
    return without;
  };
  void updateState(
    () => api.setLabels(rest),
    (s) => ({ ...s, labels: rest, threads: s.threads.map(out) }),
  ).catch((err: unknown) => showError("Couldn’t delete the group", err));
}

/** How many sessions a group's on (archived ones too: they lose it as well). */
export const usesOf = (id: string) => (queryClient.getQueryData<AppState>(stateKey)?.threads ?? []).filter((t) => t.labelId === id).length;
