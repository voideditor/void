import { ownsSession, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { readAhead } from "./chatMessages";
import type { AgentTab } from "./ChatTabs";
import type { Dragged } from "./sessionDrag";
import { chatState, goingOf, type ChatState } from "./sessionState";
import type { AgentChat, Shell } from "./shell";
import type { ShellActions } from "./shellActions";

const NO_LINES = { added: 0, removed: 0 };

/**
 * A tab's lines (docs/design.md, Line counts), and each worktree's in its task's row: its own worktree's work since it was made
 * (committed or not: status.total, as Changes' All changes counts it); none till its status is read (one being made has none).
 */
export function linesOf(status: WorktreeStatus | undefined): { added: number; removed: number } {
  return status?.total ?? NO_LINES;
}

/**
 * A tab's own worktree, its lines' (each tab its own): its branch's; else where it works, if that isn't where its session's own
 * chat works. Never that: a new tab's chat is there only till its branch is made, and the session's own tab has its lines.
 */
function ownWorktree(branch: string | undefined, chat: string | null, task: string | undefined): string | undefined {
  if (branch) return branch;
  return chat && chat !== task ? chat : undefined;
}

/**
 * What a tab's agent is doing, by its tab's icon (ChatTabs): its own chat's state (sessionState.ts), as its row has it. Never
 * new while it's shown: it's seen as it's shown (seen.ts useSeen).
 */
export function tabState(shell: Pick<Shell, "state" | "thread" | "taskRoot">, chat: ThreadInfo | undefined, going = goingOf(shell.state)): ChatState | null {
  if (!chat) return null;
  const root = shell.taskRoot;
  const state = chatState(chat, going, !!root && (root.doneAt !== undefined || !!root.canceledAt));
  return state === "new" && chat.id === shell.thread?.id ? null : state;
}

/**
 * A tab dragged (sessionDrag.tsx), any of a session of yours (the user's call, Dec 22: "any of them should be draggable out"):
 * along its bar, its place; out, a session of its own; onto another session, that one's tab (main/sessionMoves.ts: its link
 * alone, where it works as it was). The session's own tab, the whole session, as its row is.
 */
function draggedOf(shell: Pick<Shell, "taskRoot" | "state">, chat: ThreadInfo, label: string): Dragged | null {
  const root = shell.taskRoot;
  if (!root || !ownsSession(root, shell.state.accountId) || root.unassigned) return null;
  return chat.id === root.id ? { kind: "session", id: root.id, session: root.id, projectId: root.projectId, label } : { kind: "tab", id: chat.id, session: root.id, projectId: chat.projectId, label };
}

/** The session's own tab dragged: the whole session, as its row is (none for a bot's: it's its bot's as long as that's there). */
export const ownTabDrag = (shell: Pick<Shell, "taskRoot" | "state" | "agentThread" | "thread">): Dragged | null =>
  shell.taskRoot && !shell.taskRoot.botId ? draggedOf(shell, shell.taskRoot, ownTabLabel(shell)) : null;

/** A session's own tab's name, as its row has it: its title (another coding agent's chat with no session, Chat). */
export const ownTabLabel = ({ taskRoot, agentThread, thread }: Pick<Shell, "taskRoot" | "agentThread" | "thread">): string => taskRoot?.title ?? (agentThread ? "Chat" : (thread?.title ?? "Chat"));

/** The tab bar of a session of yours: another of your sessions dragged onto it joins it (sessionDrag.tsx); a bot's, none: they'd be in no list. */
export function tabBarOf({ taskRoot: root, state }: Pick<Shell, "taskRoot" | "state">): { session: string; projectId: string | null } | undefined {
  return root && !root.botId && ownsSession(root, state.accountId) ? { session: root.id, projectId: root.projectId } : undefined;
}

/** A tab's ×, the session's own too: its session archived, asked first (sessionActions.ts); none on another account's. */
export const closeOf = ({ taskRoot, state }: Pick<Shell, "taskRoot" | "state">, chat: ThreadInfo, actions: ShellActions): (() => void) | null =>
  taskRoot && ownsSession(taskRoot, state.accountId) ? () => actions.closeTab(chat.id) : null;

export function agentTabs(shell: Shell, actions: ShellActions, statuses: Record<string, WorktreeStatus> | undefined): AgentTab[] {
  const { agentChats, task, openThread } = shell;
  const going = goingOf(shell.state);
  const toTab = (agent: AgentChat, label: string): AgentTab => ({
    ...tabOf(agent, label),
    drag: draggedOf(shell, agent.chat, label),
  });
  const tabOf = ({ key, branch, chat }: AgentChat, label: string): AgentTab => ({
    key,
    label,
    state: tabState(shell, chat, going),
    lines: linesOf(statuses?.[ownWorktree(branch?.path, chat.worktreePath, task?.worktreePath) ?? ""]),
    read: () => readAhead(chat.id),
    onPick: () => openThread(chat.id),
    onClose: closeOf(shell, chat, actions),
  });
  // Each by its own name, as a session is (the user's call, Dec 22: "they all get the name of their session").
  return (agentChats ?? []).map((a) => toTab(a, a.chat.title));
}
