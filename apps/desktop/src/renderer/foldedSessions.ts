import { useSyncExternalStore } from "react";

/**
 * Chats whose agents are folded away, in the sidebar and on the board at once (docs/design.md, The sidebar: the agents under
 * each chat under its row, a level in, at any depth; the user's call, Dec 22: "you don't have to look at all the subsessions ...
 * you can expand and collapse"). Open unless folded, kept as they're left on this computer, as its open projects are
 * (openProjects.ts).
 */
const KEY = "sidebar-folded-sessions";
const listeners = new Set<() => void>();

function saved(): ReadonlySet<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

let folded = saved();

function change(next: ReadonlySet<string>): void {
  folded = next;
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // Not kept: open next time.
  }
  for (const changed of listeners) changed();
}

/** Its arrow clicked: its tabs folded away under it, or shown again. */
export function toggleSession(id: string): void {
  const next = new Set(folded);
  if (!next.delete(id)) next.add(id);
  change(next);
}

/** Those of `ids` that are folded opened out: a chat just made under them shows (boxTasks.ts). */
export function unfoldSessions(ids: readonly string[]): void {
  if (ids.some((id) => folded.has(id))) change(new Set([...folded].filter((id) => !ids.includes(id))));
}

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

export const useFoldedSessions = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => folded);
