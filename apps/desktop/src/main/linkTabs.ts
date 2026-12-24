import { existsSync } from "node:fs";
import path from "node:path";
import { isAside, isHiddenChat, type ThreadInfo } from "../shared/types";
import { serialized } from "./layout";
import type { Layout, Store } from "./store";

/**
 * Once, as each chat came to carry its session (shared/sessions.ts; the user's call, Dec 22: where chats work "should be
 * completely independent and unrelated" to whose they are): every chat the rules before put in another's session linked to
 * that one's own chat (`taskId`), closed ones too. Nothing on disk moves. Those rules, kept here alone: up a chat's parents to
 * one with none (an agent from before agents had parents, to its task's own chat: linked to it, or by its branch,
 * `layout.branches`); in a repository, that one's worktree's oldest open chat with no role (a branch's, its task's
 * worktree's). And a session archived as its worktree was (its folder moved, its chats left open): archived as sessions are
 * now, its chats closed, each of its branches marked archived itself.
 */

type Old = (chat: ThreadInfo) => ThreadInfo | null;

/** The session the rules before put a chat in, by its own chat: null for one whose parent's gone, in no repository's worktree. */
function oldSessions(threads: ThreadInfo[], branches: Record<string, string>, inRepo: (chat: ThreadInfo) => boolean): Old {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const plain = (worktree: string) => threads.filter((t) => t.worktreePath === worktree && !t.role && !t.archivedAt && !isHiddenChat(t)).sort((a, b) => a.createdAt - b.createdAt)[0];
  const parentOf = (chat: ThreadInfo): ThreadInfo | null => {
    if (chat.parentId) return byId.get(chat.parentId) ?? null;
    if (chat.role !== "agent") return null;
    if (chat.taskId) return byId.get(chat.taskId) ?? null;
    const task = chat.worktreePath ? branches[chat.worktreePath] : undefined;
    return (task && threads.find((t) => t.worktreePath === task && !t.role && !t.archivedAt)) || null;
  };
  const rootOf = (chat: ThreadInfo): ThreadInfo | null => {
    const seen = new Set<string>();
    let root = chat;
    while (root.parentId || root.role === "agent") {
      seen.add(root.id);
      const parent = parentOf(root);
      if (!parent || seen.has(parent.id)) return null;
      root = parent;
    }
    return root;
  };
  return (chat) => {
    const root = rootOf(chat);
    // In a repository, the board's rows were its worktrees: an agent whose parent's gone (or one from before agents had
    // parents, on no branch) was its worktree's session's all the same.
    const base = root ?? chat;
    if (base.worktreePath === null || !inRepo(base)) return root;
    return plain(branches[base.worktreePath] ?? base.worktreePath) ?? root;
  };
}

/** Worktrees archived: those marked so, and the branches of each (moved with it, but marked by its task's path alone). */
function archivedWith({ archivedWorktrees, branches }: Layout): Set<string> {
  const archived = new Set(archivedWorktrees);
  for (const [branch, task] of Object.entries(branches)) if (archived.has(task)) archived.add(branch);
  return archived;
}

/** What a chat's to be: linked to `taskId`, archived (`closed`); or nothing to change. */
function changeOf(chat: ThreadInfo, sessionOf: Old, archived: ReadonlySet<string>) {
  const session = isAside(chat) || isHiddenChat(chat) ? null : sessionOf(chat);
  const link = session && session.id !== chat.id ? (session.taskId ?? session.id) : undefined;
  const taskId = link !== chat.taskId ? link : undefined;
  const closed = !chat.archivedAt && chat.worktreePath !== null && archived.has(chat.worktreePath);
  return taskId === undefined && !closed ? null : { taskId, closed };
}

export async function linkTabs(store: Store): Promise<void> {
  if ((await store.layout()).linkedTabs) return;
  await serialized(async () => {
    const [threads, projects, layout] = await Promise.all([store.threads(), store.projects(), store.layout()]);
    if (layout.linkedTabs) return;
    // A repository's own checkout has a .git folder to go by: git isn't asked, so one stuck holds nothing up.
    const repos = new Set(projects.flatMap((p) => (p.path && existsSync(path.join(p.path, ".git")) ? [p.id] : [])));
    const sessionOf = oldSessions(threads, layout.branches, (t) => t.projectId !== null && repos.has(t.projectId));
    const archived = archivedWith(layout);
    const now = Date.now();
    for (const chat of threads) {
      const change = changeOf(chat, sessionOf, archived);
      const thread = change && (await store.thread(chat.id));
      if (!change || !thread) continue;
      if (change.taskId) thread.taskId = change.taskId;
      if (change.closed) thread.archivedAt ??= now;
      await store.saveThread(thread);
    }
    await store.saveLayout({ ...layout, archivedWorktrees: [...archived], linkedTabs: true });
  });
}
