import { useSyncExternalStore } from "react";
import { isSessionRoot } from "../shared/sessions";
import { NO_PROJECT, ownsSession, type AppState, type Project } from "../shared/types";
import type { Row } from "./TaskRow";

/** My sessions, including those on my other computers. Check the task's own chat, not its agents. */
export function ownsRow(row: Row, accountId: string | undefined): boolean {
  return row.kind === "remote" ? !!row.task.own : ownsSession(row.chat, accountId);
}

/** No project stays in the composer. List it in the sidebar while I have an unarchived session in it. */
export function sidebarProjects(state: AppState): Project[] {
  const project = state.projects.find((p) => p.id === NO_PROJECT);
  if (!project) return state.projects;
  if (state.remoteTasks.some((task) => task.projectId === project.id && task.own)) return state.projects;
  // A session's own chat (an agent's is its session's), its folder not archived: one archived by its path is absent from
  // worktrees even when its chats don't have an archivedAt.
  const active = state.threads.some((t) => {
    if (t.projectId !== project.id || t.archivedAt || !isSessionRoot(t) || !ownsSession(t, state.accountId)) return false;
    return !project.path || !project.git || t.worktreePath === null || project.worktrees.some((w) => w.path === t.worktreePath);
  });
  return active ? state.projects : state.projects.filter((p) => p.id !== NO_PROJECT);
}

/** Which projects are expanded in the sidebar (docs/design.md, The sidebar). Kept as they're left on this computer. */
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

/** Reveal the session when the user opens it from a board or sends a message. */
export function openProject(id: string | null): void {
  if (id && !opened.has(id)) change(new Set([...opened, id]));
}

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

export const useOpenProjects = (): ReadonlySet<string> => useSyncExternalStore(subscribe, () => opened);
