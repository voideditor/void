import { useState } from "react";
import { BOARD_GROUPS, boardGroupOf, moveTo, type BoardGroup, type TaskStatus, type WorkState } from "../shared/kanban";
import { isSideChat, type AppState, type Project, type ThreadInfo } from "../shared/types";
import { api } from "./api";
import { restoreWorktree, unarchive, updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { StateIcon } from "./stateIcons";
import { watchMove } from "./moved";
import { showError } from "./ui/ErrorPopups";

/**
 * A task's state (its TaskStatus, shared/kanban.ts: worked out, and shared with the team): while it's in progress, Running
 * (working), an agent's at work on it; Needs feedback (needs_you), one asks you; Ready (ready), its agents all done; In PR
 * (in_pr), its pull request open; Done (done), marked so (by you, its Status: nothing else moves it). Backlog, not
 * started. Its row says it with a dot (TaskRow).
 */
export type Status = "working" | "needs_you" | "ready" | "in_pr" | "backlog" | "done";
export const STATUS: Record<TaskStatus, Status> = { needs_you: "needs_you", working: "working", ready: "ready", in_pr: "in_pr", unassigned: "backlog", done: "done" };

/**
 * The board's groups: first Bots (BoardBots: its review bots), then Repeats, those asked again on a schedule (in progress),
 * over all the sessions' (the user's call, Dec 19: "bots and repeats should appear above all the session dropdowns"; Bots
 * under In progress and Repeats under Bots till then, Dec 17); then the sessions': In progress; Todo; Backlog; then at the
 * very bottom Done, those you marked so (its Status; only you move a task, running it or its agents never do: the user's
 * call, Dec 18), and Canceled, those you marked so (Linear's: closed, not done) (the user's call, Dec 19: "done and canceled
 * should go at the very bottom done shouldnt go above inprogress"; Done over In progress till then). Done and Canceled
 * folded at first, as Linear folds what's finished; a folded group opens as something's added to it (useOpenAdded). An
 * archived task isn't on it: Settings has those (Archived worktrees, Closed chats), to restore.
 */
export const GROUPS = BOARD_GROUPS;
export type GroupId = BoardGroup;
export const FOLDED: GroupId[] = ["done", "canceled"];
/** The groups over the sessions', under Bots: Repeats. */
export const ON_TOP: ReadonlySet<GroupId> = new Set(["recurring"]);

type Fold = GroupId | "bots";

/**
 * A folded group something's added to, opened (`unfold`) so it shows there (the user's call, Dec 17: "if something gets added
 * to a category ... it should always do this"): a row new on the board or come from another group (its Status picked, Run, a
 * teammate's moved), a bot made; and, for one come from another group, its part's See more opened as far as it (`show`).
 * Not as a board's first drawn, or another board's shown in its place (`scope`), nor for a teammate's task first seen
 * (synced in as the app opens).
 */
export function useOpenAdded(
  scope: string,
  rows: readonly { key: string; group: GroupId; kind: "local" | "remote" }[],
  bots: readonly { id: string }[],
  board: { folded: ReadonlySet<Fold>; unfold: (groups: ReadonlySet<Fold>) => void; show: (keys: ReadonlySet<string>) => void },
): void {
  const now = new Map<string, Fold>([...rows.map((r) => [r.key, r.group] as const), ...bots.map((b) => [`bot:${b.id}`, "bots"] as const)]);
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
export const groupOf = (status: Status, chat?: ThreadInfo, repeats = false): GroupId => boardGroupOf(status === "backlog" ? "unassigned" : status, chat, repeats);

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

/** A task moved by its Status, at once, then saved (shared/kanban.ts moveTo): to In progress, one not started starts too. */
function setStatus(chat: ThreadInfo, to: WorkState) {
  const starts = to === "in_progress" && !!chat.unassigned;
  const moved = (t: ThreadInfo): ThreadInfo => {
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

/** The Status menu's places, Linear's keys by them (0 to 4, Canceled's 4), the same for every task. */
const PLACES = [["backlog", "Backlog"], ["todo", "Todo"], ["in_progress", "In progress"], ["done", "Done"], ["canceled", "Canceled"]] as const;

/**
 * The same places, as the box's Status picks one for a new session (NewChat.tsx, opened out): each its icon and key, Done and
 * Canceled too (the user's call, Dec 19: "you SHOULD be able to send as done or canceled or anything ... it actually makes
 * sense for organization").
 */
export const STATUS_OPTIONS = PLACES.map(([value, label], i) => ({ value, label, icon: <StateIcon state={value} />, keys: String(i) }));

/**
 * A task's Status picker, its board row's status button's (TaskRow's RowStatus; the user's call, Dec 19: out of the ⋯ menu,
 * clicked where its status goes, as Linear's), the same for every task, its keys 0 to 4: Backlog, Todo, In progress, Done,
 * Canceled, each with its group's icon, the one it's in picked out (a recurring one's In progress: Recurring is where that
 * shows). Any one picked moves it into that group, whatever it was (the user's call, Dec 19: "categories you can set, move
 * freely ... its a feature not a bug"). Archiving isn't a status: its menu's Archive puts it away, off the board.
 */
export function statusMenu({ group, chat }: { group: GroupId; chat: ThreadInfo }): MenuEntry[] {
  const now = group === "recurring" ? "in_progress" : group;
  const move = (to: (typeof PLACES)[number][0]) => {
    watchMove(chat.id);
    setStatus(chat, to);
  };
  return PLACES.map(([id, label], i) => ({ label, key: String(i), icon: <StateIcon state={id} />, checked: now === id, run: () => now !== id && move(id) }));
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
