import { useSyncExternalStore } from "react";
import { isSideChat, NO_PROJECT, type AppState, type Project } from "../shared/types";

/** No project stays available to the composer. Only list it or open it by default when it has work. */
export function sidebarProjects(state: AppState): Project[] {
  const project = state.projects.find((p) => p.id === NO_PROJECT);
  if (!project) return state.projects;
  const unfiled = (item: { projectId: string | null }) => (item.projectId ?? NO_PROJECT) === NO_PROJECT;
  if (state.remoteTasks.some(unfiled) || state.repoReviewers.some(unfiled) || state.recurring.some(unfiled)) return state.projects;
  // Archived worktrees are absent from worktrees even when their chats don't have an archivedAt.
  const active = state.threads.some((t) => {
    if (!unfiled(t) || t.archivedAt || isSideChat(t)) return false;
    return !project.git || !t.worktreePath || project.worktrees.some((w) => !w.task && w.path === t.worktreePath);
  });
  return active ? state.projects : state.projects.filter((p) => p.id !== NO_PROJECT);
}

/**
 * Which projects are opened out in the sidebar, their tasks under them (docs/design.md, The sidebar): by their arrows, and
 * by a task of theirs opened from a board (it's shown there then, scrolled to and marked). Kept as they're left, this
 * computer's only.
 */
const KEY = "sidebar-opened-projects";
const listeners = new Set<() => void>();

function saved(): ReadonlySet<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return new Set(Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

let opened = saved();

function change(next: ReadonlySet<string>): void {
  opened = next;
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // Not kept: closed next time.
  }
  for (const changed of listeners) changed();
}

/** Its arrow clicked: its tasks opened out, or closed. */
export function toggleProject(id: string): void {
  const next = new Set(opened);
  if (!next.delete(id)) next.add(id);
  change(next);
}

/** Its tasks opened out, unless they are: one of them opened from its board. */
export function openProject(id: string): void {
  if (!opened.has(id)) change(new Set([...opened, id]));
}

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

export const useOpenProjects = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => opened);
