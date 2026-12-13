import { useSyncExternalStore } from "react";
import type { SkillId } from "../shared/types";

/**
 * How a task's pull request is made (docs/design.md, A task's Create PR): just made; made, then what its checks and reviews
 * find fixed till they pass; or that, then merged. Picked from the header's Create PR, kept for the next (this Mac's).
 */
export type PrMode = "pr" | "fix" | "merge";

/** Each: the button's words while it's picked, its menu's, and what its agent's asked (with its skills). */
export const PR_MODES: Record<PrMode, { label: string; option: string; text: string; skills: SkillId[] }> = {
  pr: { label: "Create PR", option: "Just PR", text: "Create a PR", skills: ["create-pr"] },
  fix: { label: "PR & Fix", option: "PR & Auto-fix results", text: "Create a PR, then watch its checks and reviews and fix what they find, pushing again, till they pass", skills: ["create-pr"] },
  merge: { label: "PR & Merge", option: "PR, Auto-fix, Auto-merge", text: "Create a PR, fix what its checks and reviews find till they pass, then merge it", skills: ["create-pr", "merge-pr"] },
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
