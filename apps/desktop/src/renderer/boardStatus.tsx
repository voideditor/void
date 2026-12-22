import { useState } from "react";
import { boardGroupOf, type BoardGroup, type TaskStatus } from "../shared/kanban";
import { isSideChat, type AppState, type Project, type ThreadInfo } from "../shared/types";
import { restoreWorktree, unarchive } from "./queries";

/**
 * A task's state (its TaskStatus, shared/kanban.ts: worked out, and shared with the team): while it's in progress, Running
 * (working), an agent's at work on it; Needs feedback (needs_you), one asks you; Ready (ready), its agents all done; In PR
 * (in_pr), its pull request open; Done (done), marked so (by you, its Status: nothing else moves it). Backlog, not
 * started. Its row says it with a dot (TaskRow).
 */
export type Status = "working" | "needs_you" | "ready" | "in_pr" | "backlog" | "done";
export const STATUS: Record<TaskStatus, Status> = { needs_you: "needs_you", working: "working", ready: "ready", in_pr: "in_pr", unassigned: "backlog", done: "done" };

/**
 * A folded group something's added to, opened (`unfold`) so it shows there (the user's call, Dec 17: "if something gets added
 * to a category ... it should always do this"): a row new on the board or come from another group (its Status picked, Run, a
 * teammate's moved), a bot made; and, for one come from another group, its part's See more opened as far as it (`show`).
 * Not as a board's first drawn, or another board's shown in its place (`scope`), nor for a teammate's task first seen
 * (synced in as the app opens).
 */
export function useOpenAdded<Fold extends string>(
  scope: string,
  rows: readonly { key: string; group: Fold; kind: "local" | "remote" }[],
  bots: readonly { id: string }[],
  board: { folded: ReadonlySet<Fold | "bots">; unfold: (groups: ReadonlySet<Fold | "bots">) => void; show: (keys: ReadonlySet<string>) => void },
): void {
  const now = new Map<string, Fold | "bots">([...rows.map((r) => [r.key, r.group] as const), ...bots.map((b) => [`bot:${b.id}`, "bots"] as const)]);
  const sig = [scope, ...[...now].map(([key, group]) => `${key}:${group}`)].join("\n");
  const [seen, setSeen] = useState({ scope, sig, groups: now });
  if (seen.sig === sig) return;
  setSeen({ scope, sig, groups: now });
  if (seen.scope !== scope) return;
  const remote = new Set(rows.filter((r) => r.kind === "remote").map((r) => r.key));
  const moved = [...now].filter(([key, group]) => seen.groups.get(key) !== group && (seen.groups.has(key) || !remote.has(key)));
  const added = new Set(moved.filter(([, group]) => board.folded.has(group)).map(([, group]) => group));
  if (added.size > 0) board.unfold(added);
  // Only one come from another group: a new one's the newest, first in its list already, and every row's new as the app
  // opens on a board before its tasks are read.
  const across = moved.filter(([key]) => seen.groups.has(key)).map(([key]) => key);
  if (across.length > 0) board.show(new Set(across));
}
/** Its group (shared/kanban.ts boardGroupOf, as the agents' tools have it too): Backlog, its Status's not started. */
export const groupOf = (status: Status, chat?: ThreadInfo, repeats = false): BoardGroup => boardGroupOf(status === "backlog" ? "unassigned" : status, chat, repeats);

/**
 * A project's archived tasks (on no board, nor in the sidebar: an archived one shown marks its project's row there): its
 * worktrees archived, a task's (not an agent's branch), each its main agent's chat; and its tasks' own chats closed,
 * those with no worktree (in a repository) or any (elsewhere).
 */
export function archivedOf(state: AppState, project: Project) {
  const chats = state.threads.filter((t) => t.projectId === project.id && !isSideChat(t));
  const trees = project.archived.filter((w) => !w.task).flatMap((w) => {
    const own = chats.filter((t) => t.worktreePath === w.path).sort((a, b) => a.createdAt - b.createdAt);
    const chat = own.find((t) => !t.role) ?? own[0];
    return chat ? [{ chat, worktreePath: w.path }] : [];
  });
  const repo = !!project.path && project.git;
  const loose = chats.filter((t) => t.archivedAt && !t.taskId && !t.role && (!repo || t.worktreePath === null)).map((chat) => ({ chat, worktreePath: null }));
  return [...trees, ...loose];
}

/**
 * A chat archived, or in a task whose worktree is: shown only to read, its input box's place a bar saying so with Restore
 * (its task's worktree back) or Reopen (its own chat, closed); null for one that isn't.
 */
export function restoreOf(state: AppState, chat: ThreadInfo): { label: string; run: () => void } | null {
  if (chat.archivedAt) return { label: "Restore", run: () => unarchive(chat.id) };
  const project = state.projects.find((p) => p.id === chat.projectId);
  const archived = chat.worktreePath === null ? undefined : project?.archived.find((w) => w.path === chat.worktreePath);
  if (!project || !archived) return null;
  return { label: "Restore", run: () => restoreWorktree(project.id, archived.task ?? archived.path) };
}
