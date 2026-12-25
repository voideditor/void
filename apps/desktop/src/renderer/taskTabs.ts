import { ownsSession, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { readAhead } from "./chatMessages";
import type { AgentTab } from "./ChatTabs";
import { draggedChat, type Dragged } from "./sessionDrag";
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
 * A tab's own worktree, its lines' (each tab its own): its branch's; else where it works, if that isn't where its bar's own chat
 * works. Never that: a new tab's chat is there only till its branch is made, and the bar's own tab has its lines.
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
 * A tab dragged (sessionDrag.tsx), any of a session of yours (the user's call, Dec 22: "any of them should be draggable out"),
 * its bar's own too, as its row is: along its bar, its place; out, a session of its own; onto another chat, under it
 * (main/sessionMoves.ts: its link alone, where it works as it was). None for one that repeats: it stays a session of its own.
 */
function draggedOf(shell: Pick<Shell, "taskRoot" | "state">, chat: ThreadInfo, label: string): Dragged | null {
  const root = shell.taskRoot;
  if (!root || !ownsSession(root, shell.state.accountId) || root.unassigned || chat.recurringId) return null;
  return draggedChat({ from: "tab", id: chat.id, label, parentId: chat.parentId, projectId: chat.projectId }, shell.state.threads);
}

/** The bar's own tab dragged: its chat, the agents under it with it, as its row is. */
export const ownTabDrag = (shell: Pick<Shell, "taskRoot" | "page" | "state" | "agentThread" | "thread">): Dragged | null =>
  shell.page ? draggedOf(shell, shell.page, ownTabLabel(shell)) : null;

/** A bar's own tab's name, as its row has it: its chat's title (another coding agent's chat with no session, Chat). */
export const ownTabLabel = ({ page, agentThread, thread }: Pick<Shell, "page" | "agentThread" | "thread">): string => page?.title ?? (agentThread ? "Chat" : (thread?.title ?? "Chat"));

/** The tab bar of a chat of yours (`over`, its own chat): another chat of yours dragged onto it goes under it (sessionDrag.tsx). */
export function tabBarOf({ taskRoot: root, page, state }: Pick<Shell, "taskRoot" | "page" | "state">): { over: string; projectId: string | null } | undefined {
  return root && page && ownsSession(root, state.accountId) ? { over: page.id, projectId: page.projectId } : undefined;
}

/** A tab's ×, the session's own too: its session archived, asked first (sessionActions.ts); none on another account's. */
export const closeOf = ({ taskRoot, state }: Pick<Shell, "taskRoot" | "state">, chat: ThreadInfo, actions: ShellActions): (() => void) | null =>
  taskRoot && ownsSession(taskRoot, state.accountId) ? () => actions.closeTab(chat.id) : null;

export function agentTabs(shell: Shell, actions: ShellActions, statuses: Record<string, WorktreeStatus> | undefined): AgentTab[] {
  const { agentChats, page, openTab } = shell;
  const going = goingOf(shell.state);
  const toTab = (agent: AgentChat, label: string): AgentTab => ({
    ...tabOf(agent, label),
    drag: draggedOf(shell, agent.chat, label),
  });
  const tabOf = ({ key, branch, chat }: AgentChat, label: string): AgentTab => ({
    key,
    label,
    state: tabState(shell, chat, going),
    // One brought over from another app: its folder's lines aren't its work (Thread.imported).
    lines: linesOf(chat.imported ? undefined : statuses?.[ownWorktree(branch?.path, chat.worktreePath, page?.worktreePath ?? undefined) ?? ""]),
    read: () => readAhead(chat.id),
    onPick: () => openTab(chat.id),
    onClose: closeOf(shell, chat, actions),
  });
  // Each by its own name, as a session is (the user's call, Dec 22: "they all get the name of their session").
  return (agentChats ?? []).map((a) => toTab(a, a.chat.title));
}
