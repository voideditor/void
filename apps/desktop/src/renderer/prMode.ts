import { useSyncExternalStore } from "react";
import type { SkillId } from "../shared/types";

/**
 * How a task's pull request is made (docs/design.md, A task's Create PR): Create, just made; Create and fix, made, then what
 * review bots and its checks find fixed till they pass; Auto-merge, that, then merged, unasked. Picked from the header's
 * Create PR, kept for the next (this Mac's).
 */
export type PrMode = "pr" | "fix" | "merge";

/**
 * Each: the button's words while it's picked (Auto-merge's: it's not clicked, its agent does it all unasked), its name and
 * line in the menu, and what its agent's asked (with its skills).
 */
export const PR_MODES: Record<PrMode, { label: string; option: string; description: string; text: string; skills: SkillId[] }> = {
  pr: { label: "Create PR", option: "Create", description: "The agent makes the PR.", text: "Create a PR", skills: ["create-pr"] },
  fix: {
    label: "Create PR",
    option: "Create and fix",
    description: "The agent makes the PR, then fixes what review bots and checks find.",
    text: "Create a PR, then read what review bots and its checks find and fix what you can, pushing again, till they pass",
    skills: ["create-pr"],
  },
  merge: {
    label: "Auto-merge",
    option: "Auto-merge",
    description: "The agent makes the PR, fixes what's found, and merges it once checks pass. No click needed.",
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
