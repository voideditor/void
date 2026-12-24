import { useSyncExternalStore } from "react";
import { shownTeam } from "./composerDrafts";

/**
 * The sessions pinned to the board (docs/design.md, Pinned), by their rows' keys, the last pinned first; each team's its own.
 * Kept on this computer for now: the team's cloud has no place for them, so a teammate doesn't see what's pinned here. A
 * session's key is its ID in the cloud too, so they can move there as they are.
 */
const KEY = "pinned-sessions";
const NONE: readonly string[] = [];
const listeners = new Set<() => void>();
const isList = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");

function saved(): Record<string, readonly string[]> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return typeof kept === "object" && kept !== null ? Object.fromEntries(Object.entries(kept).filter(([, list]) => isList(list))) : {};
  } catch {
    return {};
  }
}

let pins = saved();

const pinsNow = (): readonly string[] => pins[shownTeam() ?? ""] ?? NONE;
export const isPinned = (key: string): boolean => pinsNow().includes(key);

/** Pinned, or not any more. */
export function togglePin(key: string): void {
  const now = pinsNow();
  pins = { ...pins, [shownTeam() ?? ""]: now.includes(key) ? now.filter((k) => k !== key) : [key, ...now] };
  try {
    localStorage.setItem(KEY, JSON.stringify(pins));
  } catch {
    // Kept until the app quits, then.
  }
  for (const changed of listeners) changed();
}

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

/** The team shown's, drawn again as they change. */
export const usePins = (): readonly string[] => useSyncExternalStore(subscribe, pinsNow);
