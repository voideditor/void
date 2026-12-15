import type { Thread, Worktree } from "../shared/types";
import type { PromptContext } from "./agent/context";
import type { Store } from "./store";

// Where a task's work merges into (docs/design.md, Project › title): its own chat's (Thread.mergeInto); unset, the default
// branch. Its agents' branches and side chats go with their task.

/** A task's own chat, in its worktree: the oldest there, not closed, as its page has it (renderer/shell.ts taskRootOf). */
const ownChat = (threads: Thread[], task: string): Thread | undefined =>
  threads.filter((t) => t.worktreePath === task && !t.role).sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt) || a.createdAt - b.createdAt)[0];

/** Each task's worktree merging into its own chat's branch (Worktree.mergeInto); its agents' branches, none. */
export function markMerges(worktrees: Worktree[], chats: Thread[]): void {
  for (const w of worktrees) {
    const into = w.task ? undefined : ownChat(chats, w.path)?.mergeInto;
    if (into) w.mergeInto = into;
  }
}

/**
 * The branch a chat's work merges into, for its system prompt (PromptContext.mergeInto): its task's (an agent's branch and a
 * side chat are its task's, or on one of its); none, the default one.
 */
export async function mergeIntoOf(store: Store, thread: Thread): Promise<Pick<PromptContext, "mergeInto">> {
  const into = await (async () => {
    if (thread.worktreePath === null) return thread.taskId ? (await store.thread(thread.taskId))?.mergeInto : thread.mergeInto;
    const [threads, layout] = await Promise.all([store.threads(), store.layout()]);
    return ownChat(threads, layout.branches[thread.worktreePath] ?? thread.worktreePath)?.mergeInto;
  })();
  return into ? { mergeInto: into } : {};
}
