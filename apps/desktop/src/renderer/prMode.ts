import { useSyncExternalStore } from "react";
import type { SkillId } from "../shared/types";

/**
 * How a task's pull request is made (docs/design.md, A task's Create PR): Create, just made; Create & fix, made, then what
 * review bots and its checks find fixed till they pass; Auto-merge, that, then merged, unasked. Picked from the header's
 * Create PR, kept for the next (this Mac's).
 */
export type PrMode = "pr" | "fix" | "merge";

/**
 * Each: the button's words while it's picked (Create & fix's without "PR", or it'd be long; Auto-merge's: it's not clicked,
 * its agent does it all unasked), its name in the menu and what it does under it, and what its agent's asked (with its skills).
 */
export const PR_MODES: Record<PrMode, { label: string; option: string; description: string; text: string; skills: SkillId[] }> = {
  pr: { label: "Create PR", option: "Create", description: "Opens a PR, then stops", text: "Create a PR", skills: ["create-pr"] },
  fix: {
    label: "Create & fix",
    option: "Create & fix",
    description: "Opens a PR, then fixes what reviews and checks flag",
    text: "Create a PR, then read what review bots and its checks find and fix what you can, pushing again, till they pass",
    skills: ["create-pr"],
  },
  merge: {
    label: "Auto-merge",
    option: "Auto-merge",
    description: "Opens, fixes and merges it once checks pass",
    text: "Create a PR, fix what review bots and its checks find till they pass, then merge it",
    skills: ["create-pr", "merge-pr"],
  },
};

const KEY = "void.pr-mode";
const listeners = new Set<() => void>();
const isMode = (value: string | null): value is PrMode => value === "pr" || value === "fix" || value === "merge";

/** The way picked last; Just PR at first. */
export const prMode = (): PrMode => {
  const kept = localStorage.getItem(KEY);
  return isMode(kept) ? kept : "pr";
};

export function setPrMode(mode: PrMode) {
  localStorage.setItem(KEY, mode);
  for (const changed of listeners) changed();
}

export function usePrMode(): PrMode {
  return useSyncExternalStore((changed) => {
    listeners.add(changed);
    return () => void listeners.delete(changed);
  }, prMode);
}
