import { moveTo, type TaskStatus, type WorkState } from "../shared/kanban";
import { isSideChat, type AppState, type Project, type Thread } from "../shared/types";
import { api } from "./api";
import { restoreWorktree, unarchive, updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import type { ShellActions } from "./shellActions";
import { StateIcon } from "./stateIcons";
import { watchMove } from "./moved";
import { showError } from "./ui/ErrorPopups";

/**
 * A task's state (its TaskStatus, shared/kanban.ts: worked out, and shared with the team): while it's in progress, Running
 * (working), an agent's at work on it; Needs feedback (needs_you), one asks you; Ready (ready), its agents all done; In PR
 * (in_pr), its pull request open; Done (done), marked so (its Swarm Manager's set_task_status, or your Status menu). Backlog,
 * not started. Its row says it with a dot (TaskRow).
 */
export type Status = "working" | "needs_you" | "ready" | "in_pr" | "backlog" | "done";
export const STATUS: Record<TaskStatus, Status> = { needs_you: "needs_you", working: "working", ready: "ready", in_pr: "in_pr", unassigned: "backlog", done: "done" };

/**
 * The board's groups, Linear's, top to bottom as a task goes up them, the latest in its life first: Done, those marked so (by
 * its Swarm Manager, set_task_status, once all asked in it is finished; or by you, its Status), back In progress as it's
 * written to; In progress; Todo; Backlog. Then those out of that line: Recurring, those asked again on a schedule (in
 * progress); Archived; then Bots (BoardBots: its PR reviewers). Done and Archived folded at first, as Linear folds what's finished.
 */
export const GROUPS = [["done", "Done"], ["in_progress", "In progress"], ["todo", "Todo"], ["backlog", "Backlog"], ["recurring", "Recurring"], ["archived", "Archived"]] as const;
export type GroupId = (typeof GROUPS)[number][0];
export const FOLDED: GroupId[] = ["done", "archived"];
/**
 * Its group: Done or Backlog or Todo as its Status put it (a recurring one too, till it's asked again; a teammate's, as its
 * status says), else Recurring or In progress.
 */
export const groupOf = (status: Status, chat?: Thread, repeats = false): GroupId => {
  if (chat ? chat.doneAt !== undefined : status === "done") return "done";
  if (status === "backlog" || chat?.shelved) return chat?.todo ? "todo" : "backlog";
  return repeats ? "recurring" : "in_progress";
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

/** A task moved by its Status, at once, then saved (shared/kanban.ts moveTo): to In progress, one not started starts too. */
function setStatus(chat: Thread, to: WorkState) {
  const starts = to === "in_progress" && !!chat.unassigned;
  const moved = (t: Thread): Thread => {
    const next = { ...t };
    moveTo(next, to, Date.now());
    if (starts) delete next.unassigned;
    return next;
  };
  void updateState(
    () => api.setStatus(chat.id, to),
    (s) => ({ ...s, threads: s.threads.map((t) => (t.id === chat.id ? moved(t) : t)), replying: starts ? [...s.replying, chat.id] : s.replying }),
  ).catch((err: unknown) => showError("Couldn’t change the status", err));
}

/** What a Status takes besides: archiving it (null: it can't be, in a worktree the app didn't make), and, archived, bringing it back. */
export type StatusMoves = { archive: (() => void) | null; restore: (() => Promise<unknown>) | null };

/** The Status menu's places, Linear's keys by them (0 to 4), the same for every task. */
const PLACES = [["backlog", "Backlog"], ["todo", "Todo"], ["in_progress", "In progress"], ["done", "Done"], ["archived", "Archived"]] as const;

/**
 * A task's Status, the same for every task, as Linear's (its keys 0 to 4): Backlog, Todo, In progress, Done, Archived, each
 * with its group's icon, the one it's in picked out (a recurring one's In progress: Recurring is where that shows). Any one
 * picked moves it there, whatever it was: archived, it's brought back first; Archived, it's archived. One that can't be
 * archived (a chat on its project's own folder) has no Archived: never there and dimmed.
 */
export function statusMenu({ group, chat }: { group: GroupId; chat: Thread }, { archive, restore }: StatusMoves): MenuEntry[] {
  const now = group === "recurring" ? "in_progress" : group;
  const move = (to: (typeof PLACES)[number][0]) => {
    watchMove(chat.id);
    if (to === "archived") return archive?.();
    if (!restore) return setStatus(chat, to);
    restore().then(() => setStatus(chat, to), (err: unknown) => showError("Couldn’t change the status", err));
  };
  const can = (id: (typeof PLACES)[number][0]) => id !== "archived" || now === id || !!archive;
  return PLACES.flatMap(([id, label], i) => (can(id) ? [{ label, key: String(i), icon: <StateIcon state={id} />, checked: now === id, run: () => now !== id && move(id) }] : []));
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
