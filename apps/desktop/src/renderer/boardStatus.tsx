import type { TaskStatus } from "../shared/kanban";
import { isSideChat, type AppState, type Project, type Thread } from "../shared/types";
import { api } from "./api";
import { restoreWorktree, unarchive, updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import type { ShellActions } from "./shellActions";
import { StateIcon } from "./stateIcons";
import { showError } from "./ui/ErrorPopups";

/**
 * A task's state (its TaskStatus, shared/kanban.ts: worked out, and shared with the team): while it's in progress, Running
 * (working), an agent's at work on it; Needs feedback (needs_you), one asks you; Ready (ready), its agents all done; In PR
 * (in_pr), its pull request open; Merged (merged). Backlog, not started. Its row says it with a dot (TaskRow).
 */
export type Status = "working" | "needs_you" | "ready" | "in_pr" | "backlog" | "merged";
export const STATUS: Record<TaskStatus, Status> = { needs_you: "needs_you", working: "working", ready: "ready", in_pr: "in_pr", unassigned: "backlog", done: "merged" };

/**
 * The board's groups, Linear's, top to bottom as a task goes up them, the latest in its life first: Done, those you marked so
 * (a task moves on its own only from Backlog, or Todo, to In progress, as it's started); In progress; Todo; Backlog. Then
 * those out of that line: Recurring, those asked again every hour, day or week; Archived; then Bots (BoardBots: its PR
 * reviewers). Done and Archived folded at first, as Linear folds what's finished.
 */
export const GROUPS = [["done", "Done"], ["in_progress", "In progress"], ["todo", "Todo"], ["backlog", "Backlog"], ["recurring", "Recurring"], ["archived", "Archived"]] as const;
export type GroupId = (typeof GROUPS)[number][0];
export const FOLDED: GroupId[] = ["done", "archived"];
export const groupOf = (status: Status, chat?: Thread, repeats = false): GroupId => {
  if (repeats) return "recurring";
  if (chat?.doneAt) return "done";
  if (status === "backlog") return chat?.todo ? "todo" : "backlog";
  return "in_progress";
};

/**
 * A project's archived tasks (Archived): its worktrees archived, a task's (not an agent's branch), each its swarm manager's
 * chat; and its tasks' own chats closed, those with no worktree (in a repository) or any (elsewhere).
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

/** A task's mark, at once, then saved: Todo (not started, out of the Backlog), or Done (only ever yours to mark). */
function mark(threadId: string, save: () => Promise<AppState>, change: (t: Thread) => Thread, failed: string) {
  void updateState(save, (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? change(t) : t)) })).catch((err: unknown) => showError(failed, err));
}
export const setTodo = (threadId: string, todo: boolean) => mark(threadId, () => api.setTodo(threadId, todo), ({ todo: _, ...t }) => (todo ? { ...t, todo: true } : t), "Couldn’t change the status");
export const setDone = (threadId: string, done: boolean) => mark(threadId, () => api.setDone(threadId, done), ({ doneAt: _, ...t }) => (done ? { ...t, doneAt: Date.now() } : t), "Couldn’t change the status");

/**
 * Its Status submenu, as Linear's: a task not started, Backlog or Todo; a started one, In progress or Done (only ever yours
 * to mark); the one it's in picked out (each with its group's icon).
 */
export function statusMenu({ group, chat }: { group: GroupId; chat: Thread }): MenuEntry[] {
  const to = (id: GroupId, move: () => void): MenuEntry => ({ label: GROUPS.find(([g]) => g === id)?.[1] ?? id, icon: <StateIcon state={id} />, checked: group === id, run: group === id ? () => {} : move });
  return chat.unassigned
    ? [to("backlog", () => setTodo(chat.id, false)), to("todo", () => setTodo(chat.id, true))]
    : [to("in_progress", () => setDone(chat.id, false)), to("done", () => setDone(chat.id, true))];
}

/**
 * A chat archived, or in a task whose worktree is: shown only to read, its input box's place a bar saying so with Restore
 * (its task's worktree back) or Reopen (its own chat, closed); null for one that isn't.
 */
export function restoreOf(state: AppState, chat: Thread): { label: string; run: () => void } | null {
  if (chat.archivedAt) return { label: "Restore", run: () => unarchive(chat.id) };
  const project = state.projects.find((p) => p.id === chat.projectId);
  const archived = chat.worktreePath === null ? undefined : project?.archived.find((w) => w.path === chat.worktreePath);
  if (!project || !archived) return null;
  return { label: "Restore", run: () => restoreWorktree(project.id, archived.task ?? archived.path) };
}

/** An archived task's: back on the board (its worktree restored, or its chat reopened), or deleted. */
export function archivedMenu({ chat, worktreePath }: { chat: Thread; worktreePath: string | null }, actions: Pick<ShellActions, "deleteWorktree" | "remove">): MenuEntry[] {
  const { projectId } = chat;
  if (worktreePath && projectId) {
    return [{ label: "Restore", run: () => restoreWorktree(projectId, worktreePath) }, "separator", { label: "Delete…", key: "d", run: () => actions.deleteWorktree(projectId, worktreePath), danger: true }];
  }
  return [{ label: "Restore", run: () => unarchive(chat.id) }, "separator", { label: "Delete…", key: "d", run: () => actions.remove(chat.id), danger: true }];
}
