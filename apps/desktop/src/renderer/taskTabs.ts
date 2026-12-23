import type { AppState, ThreadInfo, WorktreeStatus } from "../shared/types";
import { readChangesOf } from "./changesFirst";
import { readAhead } from "./chatMessages";
import type { AgentTab } from "./ChatTabs";
import { tabNames, type AgentChat, type Shell } from "./shell";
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

/**
 * What a tab's agent is doing, by its tab's icon (ChatTabs), as its task's row says of them all together (shared/kanban.ts
 * taskStatus): asking you (a teammate's request, a question or an approval its reply waits on), at work (a reply, its
 * background agents or commands), or cut off by a quit.
 */
export function tabAttention(state: AppState, chat: ThreadInfo | undefined): AgentTab["attention"] {
  if (!chat) return;
  const { id } = chat;
  if (state.teammateRequests.some((r) => r.chatId === id) || state.requests.some((r) => r.threadId === id) || chat.awaiting) return "asking";
  if (state.replying.includes(id) || (state.subagents[id] ?? 0) > 0 || state.work[id]?.some((w) => w.background && w.endedAt === null)) return "running";
  return chat.stopped?.by === "quit" ? "interrupted" : undefined;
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
    onClose: () => (branch && task ? actions.removeAgent(chat.id, task.projectId, branch.path, label) : actions.remove(chat.id, label)),
  });
  const all = agentChats ?? [];
  // Named as links to them are too (tabNameOf): Agent 1, 2…
  const names = tabNames(all);
  return all.map((a) => toTab(a, names.get(a.chat.id) ?? ""));
}
