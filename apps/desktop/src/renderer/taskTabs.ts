import type { WorktreeStatus } from "../shared/types";
import { readChangesOf } from "./changesFirst";
import type { AgentTab } from "./ChatTabs";
import { tabNames, type AgentChat, type Shell } from "./shell";
import type { ShellActions } from "./shellActions";

const NO_LINES = { added: 0, removed: 0 };

/**
 * A tab's lines (docs/design.md, Tabs), and each worktree's in its task's row: its own worktree's alone, its branch's since it
 * left its base; none till its status is read (one being made has none); merged, only what's not committed since (its work's
 * gone where it goes).
 */
export function linesOf(status: WorktreeStatus | undefined): { added: number; removed: number } {
  if (!status) return NO_LINES;
  return status.merge === "merged" ? { added: status.added, removed: status.removed } : status.total;
}

/**
 * An agent's tab's own worktree, its lines' (each tab its own): its branch's; else one of its own that isn't the task's. Never
 * the task's: a new agent's chat is there only till its branch is made, and the Swarm Manager's tab has its lines.
 */
function ownWorktree(branch: string | undefined, chat: string | null, task: string | undefined): string | undefined {
  if (branch) return branch;
  return chat && chat !== task ? chat : undefined;
}

export function agentTabs(shell: Shell, actions: ShellActions, statuses: Record<string, WorktreeStatus> | undefined): AgentTab[] {
  const { agentChats, task, pickThread } = shell;
  const toTab = ({ key, branch, chat }: AgentChat, label: string): AgentTab => ({
    key,
    label,
    lines: linesOf(statuses?.[ownWorktree(branch?.path, chat.worktreePath, task?.worktreePath) ?? ""]),
    read: () => readChangesOf(chat.projectId, branch?.path ?? chat.worktreePath),
    onPick: () => pickThread(chat.id),
    // A branch's agent goes with its branch, one working here with its chat: asking first, either way.
    onClose: () => (branch && task ? actions.removeAgent(task.projectId, branch.path, label) : actions.remove(chat.id, label)),
    reviewer: chat.role === "reviewer" ? { cloud: !!chat.cloudBot, review: chat.review } : undefined,
  });
  const reviewing = (a: AgentChat) => a.chat.role === "reviewer";
  const all = agentChats ?? [];
  // Named as links to them are too (tabNameOf): Agent 1, 2…, then Reviewer 1, 2…
  const names = tabNames(all);
  return [...all.filter((a) => !reviewing(a)), ...all.filter(reviewing)].map((a) => toTab(a, names.get(a.chat.id) ?? ""));
}

