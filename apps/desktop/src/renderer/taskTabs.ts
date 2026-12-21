import type { AppState, ThreadInfo, WorktreeStatus } from "../shared/types";
import { readChangesOf } from "./changesFirst";
import { readAhead } from "./chatMessages";
import type { AgentTab } from "./ChatTabs";
import { tabNameOf, tabNames, type AgentChat, type Shell } from "./shell";
import type { ShellActions } from "./shellActions";

const NO_LINES = { added: 0, removed: 0 };

/**
 * A tab's lines (docs/design.md, Tabs), and each worktree's in its task's row: what its own worktree hasn't committed yet (since
 * its last commit), none once it's all committed; none till its status is read (one being made has none).
 */
export function linesOf(status: WorktreeStatus | undefined): { added: number; removed: number } {
  if (!status) return NO_LINES;
  return { added: status.added, removed: status.removed };
}

/**
 * An agent's tab's own worktree, its lines' (each tab its own): its branch's; else one of its own that isn't the task's. Never
 * the task's: a new agent's chat is there only till its branch is made, and the Main agent's tab has its lines.
 */
function ownWorktree(branch: string | undefined, chat: string | null, task: string | undefined): string | undefined {
  if (branch) return branch;
  return chat && chat !== task ? chat : undefined;
}

/** As a chat's tab is reached (pointed at, or come to by the keyboard): its messages read, and the changes of where it works. */
export function reachTab(chat: Pick<ThreadInfo, "id" | "projectId">, worktree: string | null): void {
  readAhead(chat.id);
  readChangesOf(chat.projectId, worktree);
}

export function tabAttention(state: AppState, chat: ThreadInfo | undefined): AgentTab["attention"] {
  if (!chat) return;
  if (state.teammateRequests.some((request) => request.chatId === chat.id)) return "asking";
  return chat.stopped?.by === "quit" && !state.replying.includes(chat.id) ? "interrupted" : undefined;
}

export function agentTabs(shell: Shell, actions: ShellActions, statuses: Record<string, WorktreeStatus> | undefined): AgentTab[] {
  const { agentChats, task, pickThread } = shell;
  const toTab = ({ key, branch, chat }: AgentChat, label: string): AgentTab => ({
    key,
    label,
    attention: tabAttention(shell.state, chat),
    lines: linesOf(statuses?.[ownWorktree(branch?.path, chat.worktreePath, task?.worktreePath) ?? ""]),
    read: () => reachTab(chat, branch?.path ?? chat.worktreePath),
    onPick: () => pickThread(chat.id),
    // A branch's agent goes with its branch, one working here with its chat: asking first, either way.
    onClose: () => (branch && task ? actions.removeAgent(task.projectId, branch.path, label) : actions.remove(chat.id, label)),
  });
  const all = agentChats ?? [];
  // Named as links to them are too (tabNameOf): Agent 1, 2…
  const names = tabNames(all);
  return all.map((a) => toTab(a, names.get(a.chat.id) ?? ""));
}

/**
 * The agents the chat `chat` set working that are at work (replying, or owing it a report: AppState.owing), by their chats'
 * IDs, each named as it shows: a task's agent as its tab (Agent 1), a background agent as its card is. What it handed them (a
 * spec's items) is theirs, in progress, meanwhile (shared/specState.ts shownState).
 */
export function agentsAtWork(state: AppState, chat: string): ReadonlyMap<string, string> {
  const busy = (id: string) => state.owing.includes(id) || state.replying.includes(id);
  const agents = state.threads.filter((t) => t.parentId === chat && !t.archivedAt && busy(t.id)).map((t): [string, string] => [t.id, tabNameOf(state, t.id) ?? t.title]);
  const background = (state.work[chat] ?? []).filter((w) => w.kind === "agent" && (w.endedAt === null || busy(w.id))).map((w): [string, string] => [w.id, `background agent ${w.title}`]);
  return new Map([...agents, ...background]);
}
