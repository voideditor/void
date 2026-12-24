import type { AppState, ThreadInfo, WorktreeStatus } from "../shared/types";
import { readAhead } from "./chatMessages";
import type { AgentTab } from "./ChatTabs";
import { agentsOf, tabNames, taskAt, type AgentChat, type Shell } from "./shell";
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

export function tabAttention(state: AppState, chat: ThreadInfo | undefined): AgentTab["attention"] {
  if (!chat) return;
  if (state.teammateRequests.some((request) => request.chatId === chat.id)) return "asking";
  return chat.stopped?.by === "quit" && !state.replying.includes(chat.id) ? "interrupted" : undefined;
}

/** The agents of the session whose own chat is `root`, as its page's tabs have them, wherever it's shown. */
export function sessionTabsOf(state: AppState, root: ThreadInfo): AgentChat[] {
  const project = state.projects.find((p) => p.id === root.projectId);
  return agentsOf(state.threads, project?.git ? taskAt(project, root) : null, root);
}

export function agentTabs(shell: Shell, actions: ShellActions, statuses: Record<string, WorktreeStatus> | undefined): AgentTab[] {
  const { agentChats, task, openThread } = shell;
  const toTab = ({ key, branch, chat }: AgentChat, label: string): AgentTab => ({
    key,
    label,
    attention: tabAttention(shell.state, chat),
    lines: linesOf(statuses?.[ownWorktree(branch?.path, chat.worktreePath, task?.worktreePath) ?? ""]),
    read: () => readAhead(chat.id),
    onPick: () => openThread(chat.id),
    // A branch's agent goes with its branch, one working here with its chat: asking first, either way.
    onClose: () => (branch && task ? actions.removeAgent(chat.id, task.projectId, branch.path, label) : actions.remove(chat.id, label)),
  });
  const all = agentChats ?? [];
  // Named as links to them are too (tabNameOf): Agent 1, 2…
  const names = tabNames(all);
  return all.map((a) => toTab(a, names.get(a.chat.id) ?? ""));
}
