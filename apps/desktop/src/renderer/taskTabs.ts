import { isBots } from "../shared/bots";
import { ownsSession, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { readAhead } from "./chatMessages";
import { renameThread } from "./queries";
import type { AgentTab } from "./ChatTabs";
import { draggedChat, type Dragged, type Onto } from "./sessionDrag";
import { chatState, goingOf, type ChatState } from "./sessionState";
import type { AgentChat, Shell } from "./shell";
import type { ShellActions } from "./shellActions";

const NO_LINES = { added: 0, removed: 0 };

/**
 * A chat's lines (docs/design.md, Line counts), its tab's and its row's alike: the work of the worktree it works in (`at`) since
 * that was made (committed or not: status.total, as Changes' All changes counts it), never its agents'. None where the chat over
 * it works too (`over`): that one's tab and row have them (a new agent's there only till its branch is made). None till its
 * status is read (one being made has none).
 */
export function linesOf(statuses: Record<string, WorktreeStatus> | undefined, at: string | null | undefined, over?: string | null): { added: number; removed: number } {
  const status = at && at !== over ? statuses?.[at] : undefined;
  return status?.total ?? NO_LINES;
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
 * (main/sessionMoves.ts: its link alone, where it works as it was). None for one that repeats: it stays a session of its own;
 * nor for a bot's session's own: it's its bot's as long as that's there.
 */
function draggedOf(shell: Pick<Shell, "taskRoot" | "state">, chat: ThreadInfo, label: string): Dragged | null {
  const root = shell.taskRoot;
  if (!root || !ownsSession(root, shell.state.accountId) || root.unassigned || chat.recurringId || isBots(shell.state.bots, chat)) return null;
  return draggedChat({ from: "tab", id: chat.id, label, parentId: chat.parentId, projectId: chat.projectId }, shell.state.threads);
}

/** The bar's own tab dragged: its chat, the agents under it with it, as its row is. */
export const ownTabDrag = (shell: Pick<Shell, "taskRoot" | "page" | "state" | "agentThread" | "thread">): Dragged | null =>
  shell.page ? draggedOf(shell, shell.page, ownTabLabel(shell)) : null;

/**
 * A tab's chat renamed in place, double-clicked (ChatTabs.tsx TabItem; the user's call, Dec 26: "add double click on tab to
 * rename"), as its row is in the sidebar: one of yours; a teammate's, none.
 */
export const renameOf = ({ state }: Pick<Shell, "state">, chat: ThreadInfo): ((title: string) => void) | undefined =>
  ownsSession(chat, state.accountId) && !chat.unassigned ? (title) => renameThread(chat.id, title) : undefined;

/** A bar's own tab's name, as its row has it: its chat's title (another coding agent's chat with no session, Chat). */
export const ownTabLabel = ({ page, agentThread, thread }: Pick<Shell, "page" | "agentThread" | "thread">): string => page?.title ?? (agentThread ? "Chat" : (thread?.title ?? "Chat"));

/** The tab bar of a chat of yours (its own chat): another chat of yours dragged onto it goes under it, or switches places with it (sessionDrag.tsx); a bot's session's, none: it'd be in no list. */
export function tabBarOf({ taskRoot: root, page, state }: Pick<Shell, "taskRoot" | "page" | "state">): Onto | undefined {
  return root && page && !isBots(state.bots, root) && ownsSession(root, state.accountId) ? { chat: page.id, projectId: page.projectId, over: page.parentId ?? null } : undefined;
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
  const tabOf = ({ key, chat }: AgentChat, label: string): AgentTab => ({
    key,
    label,
    state: tabState(shell, chat, going),
    lines: linesOf(statuses, chat.worktreePath, page?.worktreePath),
    read: () => readAhead(chat.id),
    onPick: () => openTab(chat.id),
    onClose: closeOf(shell, chat, actions),
    onRename: renameOf(shell, chat),
  });
  // Each by its own name, as a session is (the user's call, Dec 22: "they all get the name of their session").
  return (agentChats ?? []).map((a) => toTab(a, a.chat.title));
}
