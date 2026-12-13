import { Archive, Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, GitMerge, GitPullRequestArrow, Timer, type LucideIcon } from "lucide-react";
import type { TaskStatus } from "../shared/kanban";
import { isSideChat, type AppState, type Project, type Thread } from "../shared/types";
import { api } from "./api";
import { restoreWorktree, unarchive, updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import type { ShellActions } from "./shellActions";
import { showError } from "./ui/ErrorPopups";

/**
 * A task's state (its TaskStatus, shared/kanban.ts: worked out, and shared with the team), an icon at its row's left while
 * it's in progress: Running (working), an agent's at work on it; Needs feedback, it waits on you (needs_you: asking; ready:
 * its agents all done, paused); Created PR (in_pr), its pull request open; Merged PR (merged), its row suggesting Done.
 * Backlog, not started.
 */
export type Status = "working" | "needs_you" | "ready" | "in_pr" | "backlog" | "merged";
export const STATUS: Record<TaskStatus, Status> = { needs_you: "needs_you", working: "working", ready: "ready", in_pr: "in_pr", unassigned: "backlog", done: "merged" };

/**
 * The board's groups, Linear's: a task moves on its own only from Backlog (or Todo, moved there) to In progress, as it's
 * started; it's Done only once you mark it so (a merged one's row suggests it); Archived, those archived. Then Bots
 * (BoardBots: its PR reviewers). Done and Archived folded at first, as Linear folds what's finished.
 */
export const GROUPS = [["backlog", "Backlog"], ["todo", "Todo"], ["in_progress", "In progress"], ["done", "Done"], ["archived", "Archived"]] as const;
export type GroupId = (typeof GROUPS)[number][0];
export const FOLDED: GroupId[] = ["done", "archived"];
export const groupOf = (status: Status, chat?: Thread): GroupId => {
  if (chat?.doneAt) return "done";
  if (status === "backlog") return chat?.todo ? "todo" : "backlog";
  return "in_progress";
};

/**
 * Each state's icon (lucide's, 14), in its color (styles.css), and each group's on its heading: what needs feedback an
 * alert, what's running a timer, Created PR its pull request, Merged PR its merge; Backlog a dashed ring, Todo a ring, In
 * progress a ring with a dot, Done a check, Archived a box. A row out of In progress has its group's.
 */
const ICON: Record<Status | GroupId, LucideIcon> = {
  working: Timer, needs_you: CircleAlert, ready: CircleAlert, in_pr: GitPullRequestArrow, merged: GitMerge,
  backlog: CircleDashed, todo: Circle, in_progress: CircleDot, done: CircleCheck, archived: Archive,
};

/** A status's icon (or a group's), in its color (styles.css). */
export function StatusIcon({ status }: { status: Status | GroupId }) {
  const Icon = ICON[status];
  return <Icon size={14} className="status-icon" data-status={status} aria-hidden />;
}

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
export const setTodo = (threadId: string, todo: boolean) => mark(threadId, () => api.setTodo(threadId, todo), ({ todo: _, ...t }) => (todo ? { ...t, todo: true } : t), "Couldn’t move it");
export const setDone = (threadId: string, done: boolean) => mark(threadId, () => api.setDone(threadId, done), ({ doneAt: _, ...t }) => (done ? { ...t, doneAt: Date.now() } : t), "Couldn’t mark it");

/**
 * Its Status submenu, as Linear's: a task not started, Backlog or Todo; a started one, In progress or Done (only ever yours
 * to mark); the one it's in picked out (each with its group's icon).
 */
export function statusMenu({ group, chat }: { group: GroupId; chat: Thread }): MenuEntry[] {
  const to = (id: GroupId, move: () => void): MenuEntry => ({ label: GROUPS.find(([g]) => g === id)?.[1] ?? id, icon: <StatusIcon status={id} />, checked: group === id, run: group === id ? () => {} : move });
  return chat.unassigned
    ? [to("backlog", () => setTodo(chat.id, false)), to("todo", () => setTodo(chat.id, true))]
    : [to("in_progress", () => setDone(chat.id, false)), to("done", () => setDone(chat.id, true))];
}

/** An archived task's: back on the board (its worktree restored, or its chat reopened), or deleted. */
export function archivedMenu({ chat, worktreePath }: { chat: Thread; worktreePath: string | null }, actions: Pick<ShellActions, "deleteWorktree" | "remove">): MenuEntry[] {
  const { projectId } = chat;
  if (worktreePath && projectId) {
    return [{ label: "Restore", run: () => restoreWorktree(projectId, worktreePath) }, "separator", { label: "Delete…", key: "d", run: () => actions.deleteWorktree(projectId, worktreePath), danger: true }];
  }
  return [{ label: "Reopen", run: () => unarchive(chat.id) }, "separator", { label: "Delete…", key: "d", run: () => actions.remove(chat.id), danger: true }];
}
