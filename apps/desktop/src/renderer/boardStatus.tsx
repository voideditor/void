import { useState } from "react";
import { BOARD_GROUPS, boardGroupName, moveTo, type BoardGroup, type WorkState } from "../shared/kanban";
import { isSideChat, type AppState, type Project, type Thread } from "../shared/types";
import { api } from "./api";
import { restoreWorktree, unarchive, updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { StateIcon } from "./stateIcons";
import { watchMove } from "./moved";
import { showError } from "./ui/ErrorPopups";

export const GROUPS = BOARD_GROUPS;
export type GroupId = BoardGroup;
export const FOLDED: GroupId[] = ["done", "canceled"];
/** The groups over Bots: In progress and those over it. */
export const OVER_BOTS: ReadonlySet<GroupId> = new Set(GROUPS.slice(0, GROUPS.findIndex(([id]) => id === "in_progress") + 1).map(([id]) => id));

type Fold = GroupId | "bots";

/**
 * A folded group something's added to, opened (`unfold`) so it shows there (the user's call, Dec 17: "if something gets added
 * to a category ... it should always do this"): a row new on the board or come from another group (its Status picked, Run, a
 * teammate's moved), a bot made. Not as a board's first drawn, or another board's shown in its place (`scope`), nor for a
 * teammate's task first seen (synced in as the app opens).
 */
export function useOpenAdded(
  scope: string,
  rows: readonly { key: string; group: GroupId; kind: "local" | "remote" }[],
  bots: readonly { id: string }[],
  board: { folded: ReadonlySet<Fold>; unfold: (groups: ReadonlySet<Fold>) => void },
): void {
  const now = new Map<string, Fold>([...rows.map((r) => [r.key, r.group] as const), ...bots.map((b) => [`bot:${b.id}`, "bots"] as const)]);
  const sig = [scope, ...[...now].map(([key, group]) => `${key}:${group}`)].join("\n");
  const [seen, setSeen] = useState({ scope, sig, groups: now });
  if (seen.sig === sig) return;
  setSeen({ scope, sig, groups: now });
  if (seen.scope !== scope) return;
  const remote = new Set(rows.filter((r) => r.kind === "remote").map((r) => r.key));
  const moved = ([key, group]: [string, Fold]) => seen.groups.get(key) !== group && (seen.groups.has(key) || !remote.has(key));
  const added = new Set([...now].filter((entry) => moved(entry) && board.folded.has(entry[1])).map(([, group]) => group));
  if (added.size > 0) board.unfold(added);
}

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

/** Keep the shortcuts for each status stable when the list changes. */
const PLACES = [["in_progress", "2"], ["done", "3"], ["canceled", "4"]] as const;

export function statusMenu({ group, chat }: { group: GroupId; chat: Thread }): MenuEntry[] {
  const now = group === "recurring" ? "in_progress" : group;
  const move = (to: WorkState) => {
    watchMove(chat.id);
    setStatus(chat, to);
  };
  return PLACES.map(([id, key]) => ({ label: boardGroupName(id), key, icon: <StateIcon state={id} />, checked: now === id, run: () => now !== id && move(id) }));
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
