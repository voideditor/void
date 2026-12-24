import { useSyncExternalStore } from "react";
import { isSideChat, NO_PROJECT, ownsSession, type AppState, type Project } from "../shared/types";
import type { Row } from "./TaskRow";

/** My sessions, including those on my other computers. Check the task's own chat, not its agents. */
export function ownsRow(row: Row, state: AppState): boolean {
  return row.kind === "remote" ? !!row.task.own : ownsSession(row.chat, state.accountId);
}

/** No project stays in the composer. List it in the sidebar while I have an unarchived session in it. */
export function sidebarProjects(state: AppState): Project[] {
  const project = state.projects.find((p) => p.id === NO_PROJECT);
  if (!project) return state.projects;
  if (state.remoteTasks.some((task) => task.projectId === project.id && task.own)) return state.projects;
  // A session's own chat (a tab's is its session's), its folder not archived: one archived by its path is absent from
  // worktrees even when its chats don't have an archivedAt.
  const active = state.threads.some((t) => {
    if (t.projectId !== project.id || t.archivedAt || t.taskId || isSideChat(t) || !ownsSession(t, state.accountId)) return false;
    return !project.path || !project.git || t.worktreePath === null || project.worktrees.some((w) => w.path === t.worktreePath);
  });
  return active ? state.projects : state.projects.filter((p) => p.id !== NO_PROJECT);
}

/** What's opened out in a list, by ID, kept on this computer as it's left (`key`). */
export function keptOpen(key: string): ReadonlySet<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return new Set(Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function keepOpen(key: string, opened: ReadonlySet<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...opened]));
  } catch {
    // Not kept: closed next time.
  }
}

/** Which projects are expanded in the sidebar (docs/design.md, The sidebar). */
const KEY = "sidebar-opened-projects";
const listeners = new Set<() => void>();

let opened = keptOpen(KEY);

function change(next: ReadonlySet<string>): void {
  opened = next;
  keepOpen(KEY, next);
  for (const changed of listeners) changed();
}

/** Its arrow clicked: its tasks opened out, or closed. */
export function toggleProject(id: string): void {
  const next = new Set(opened);
  if (!next.delete(id)) next.add(id);
  change(next);
}

/** Reveal the session when the user opens it from a board or sends a message. */
export function openProject(id: string | null): void {
  if (id && !opened.has(id)) change(new Set([...opened, id]));
}

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

export const useOpenProjects = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => opened);
