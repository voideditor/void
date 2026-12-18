import { useSyncExternalStore } from "react";

/** Just me, a project's board's: the next task sent from it isn't shared with the team, and sending it turns Just me off. */
const KEY = "task-visibility:";
const listeners = new Set<() => void>();

const isOn = (projectId: string) => {
  try {
    return localStorage.getItem(KEY + projectId) === "private";
  } catch {
    return false;
  }
};

export function setIncognito(projectId: string, on: boolean): void {
  try {
    localStorage.setItem(KEY + projectId, on ? "private" : "shared");
  } catch {
    // Not kept: shared next time.
  }
  for (const changed of listeners) changed();
}

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

export const useIncognito = (projectId: string | undefined): boolean => useSyncExternalStore(subscribe, () => !!projectId && isOn(projectId));
