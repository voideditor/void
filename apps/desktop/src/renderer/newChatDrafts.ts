import { useSyncExternalStore } from "react";
import type { Target } from "./target";

const STORAGE = "new-chat-drafts";

const isDrafts = (value: unknown): value is Record<string, string> =>
  typeof value === "object" && value !== null && Object.values(value).every((text) => typeof text === "string");

/** What's typed in the board's box and not sent, by the place it's for, kept after a restart too. */
let drafts: Record<string, string> = (() => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? "{}");
    return isDrafts(saved) ? saved : {};
  } catch {
    return {};
  }
})();

export const draftKey = (place: Target) => `${place.projectId ?? ""}\0${place.worktreePath ?? ""}`;

export const draftOf = (key: string): string => drafts[key] ?? "";

/** The boxes showing drafts, told of each change: one put back while its board's still shown (a ⌘↩ that failed) shows at once. */
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** What's typed for a place, as it changes. */
export const useDraft = (key: string) => useSyncExternalStore(subscribe, () => draftOf(key));

/** "" keeps nothing. */
export function setDraft(key: string, text: string): void {
  if (draftOf(key) === text) return;
  const { [key]: _, ...rest } = drafts;
  drafts = text ? { ...rest, [key]: text } : rest;
  for (const listener of listeners) listener();
  try {
    localStorage.setItem(STORAGE, JSON.stringify(drafts));
  } catch {
    // Kept until the app quits, then.
  }
}

/** What's typed for one place, taken to another in place of what's there; with nothing typed, nothing moves. */
export function moveDraft(from: string, to: string): void {
  const text = draftOf(from);
  if (from === to || !text) return;
  setDraft(to, text);
  setDraft(from, "");
}
