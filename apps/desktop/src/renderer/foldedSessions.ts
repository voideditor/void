import { useSyncExternalStore } from "react";
import { savedIds, saveIds } from "./savedIds";

/** Where a chat's row is: the sidebar's, or a board's. */
export type RowPlace = "sidebar" | "board";

/**
 * Chats whose agents are folded away, in the sidebar and on the boards each their own (Andrew's call, Dec 29: "the expansion state of the
 * sessions need to be independent between left sidebar and board"; both at once till then), by docs/design.md, The sidebar: the agents under
 * each chat under its row, a level in, at any depth (the user's call, Dec 22: "you don't have to look at all the subsessions ...
 * you can expand and collapse"). Open unless folded, kept as they're left on this computer, as its open projects are
 * (openProjects.ts).
 */
const KEYS: Record<RowPlace, string> = { sidebar: "sidebar-folded-sessions", board: "board-folded-sessions" };
const listeners = new Set<() => void>();

// The boards' as the sidebar's were, kept when they were one, till one's folded or opened there.
const folded: Record<RowPlace, ReadonlySet<string>> = { sidebar: savedIds(KEYS.sidebar), board: savedIds(KEYS.board, KEYS.sidebar) };

function change(place: RowPlace, next: ReadonlySet<string>): void {
  // The boards' kept as they are now, before the sidebar's change.
  if (place === "sidebar") saveIds(KEYS.board, folded.board);
  folded[place] = next;
  saveIds(KEYS[place], next);
  for (const changed of listeners) changed();
}

/** Its arrow clicked: its tabs folded away under it there, or shown again. */
export function toggleSession(place: RowPlace, id: string): void {
  const next = new Set(folded[place]);
  if (!next.delete(id)) next.add(id);
  change(place, next);
}

/** Those of `ids` folded there (`place`) opened out: a chat just made or moved under them (boxTasks.ts, sessionDrag.tsx), or gone to there, shows. */
export function unfold(place: RowPlace, ids: readonly string[]): void {
  if (ids.some((id) => folded[place].has(id))) change(place, new Set([...folded[place]].filter((id) => !ids.includes(id))));
}

export const unfoldOnBoard = (ids: readonly string[]): void => unfold("board", ids);

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

export const useFoldedSessions = (place: RowPlace): ReadonlySet<string> => useSyncExternalStore(subscribe, () => folded[place]);
