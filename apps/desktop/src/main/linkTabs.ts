import { existsSync } from "node:fs";
import path from "node:path";
import { isAgent, lookup } from "../shared/sessions";
import { isAside, isHiddenChat, type ThreadInfo } from "../shared/types";
import { serialized } from "./layout";
import type { Layout, Store } from "./store";

/**
 * Once, as each chat came to carry its session (shared/sessions.ts; the user's call, Dec 22: where chats work "should be
 * completely independent and unrelated" to whose they are): every chat the rules before put in another's session, reporting
 * to none, put under that one's own chat (`parentId`), closed ones too. Nothing on disk moves. Those rules, kept here alone:
 * up a chat's parents to one with none; in a repository, that one's worktree's oldest open chat with no role (a branch's, by
 * `layout.branches`, its task's worktree's). And a session archived as its worktree was (its folder moved, its chats left
 * open): archived as sessions are now, its chats closed, each of its branches marked archived itself.
 */

type Old = (chat: ThreadInfo) => ThreadInfo | null;

/** The session the rules before put a chat in, by its own chat: null for one whose parent's gone, in no repository's worktree. */
function oldSessions(threads: ThreadInfo[], branches: Record<string, string>, inRepo: (chat: ThreadInfo) => boolean): Old {
  const byId = new Map(threads.map((t) => [t.id, t]));
  const plain = (worktree: string) => threads.filter((t) => t.worktreePath === worktree && !t.role && !t.parentId && !t.archivedAt && !isHiddenChat(t)).sort((a, b) => a.createdAt - b.createdAt)[0];
  const rootOf = (chat: ThreadInfo): ThreadInfo | null => {
    const seen = new Set<string>();
    let root = chat;
    while (root.parentId) {
      seen.add(root.id);
      const parent = byId.get(root.parentId);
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

/** What a chat's to be: under `parentId` (one reporting to none, or to one that's gone, in another's session by those rules), archived (`closed`); or nothing to change. */
function changeOf(chat: ThreadInfo, sessionOf: Old, archived: ReadonlySet<string>, there: ReadonlySet<string>) {
  const linked = chat.parentId !== undefined && there.has(chat.parentId);
  const session = isAside(chat) || isHiddenChat(chat) || linked ? null : sessionOf(chat);
  const parentId = session && session.id !== chat.id ? session.id : undefined;
  const closed = !chat.archivedAt && chat.worktreePath !== null && archived.has(chat.worktreePath);
  return parentId === undefined && !closed ? null : { parentId, closed };
}

/**
 * Each open agent under a closed chat, or one that's gone, put under the nearest open one over it, or, with none, made a session
 * of its own: only what's under an open chat has a row (Kanban.tsx rowsOf) and is reached by name (send_message). Till Dec 24 a tab
 * was its session's whatever became of the one that started it, so it could be left so; looked at as the app starts, each time.
 */
export async function liftFromClosed(store: Store): Promise<void> {
  const threads = await store.threads();
  const byId = lookup(threads);
  const openOver = (chat: ThreadInfo): string | undefined => {
    const seen = new Set([chat.id]);
    let up = chat.parentId;
    while (up !== undefined && !seen.has(up)) {
      const over = byId(up);
      if (over && !over.archivedAt) return up;
      seen.add(up);
      up = over?.parentId;
    }
    return undefined;
  };
  for (const chat of threads.filter((t) => !t.archivedAt && isAgent(t))) {
    const over = openOver(chat);
    if (over === chat.parentId) continue;
    await store.update(chat.id, (t) => {
      delete t.owed;
      delete t.tabOrder;
      if (over === undefined) delete t.parentId;
      else t.parentId = over;
    });
  }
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
    const there = new Set(threads.map((t) => t.id));
    const now = Date.now();
    for (const chat of threads) {
      const change = changeOf(chat, sessionOf, archived, there);
      const thread = change && (await store.thread(chat.id));
      if (!change || !thread) continue;
      if (change.parentId) thread.parentId = change.parentId;
      if (change.closed) thread.archivedAt ??= now;
      await store.saveThread(thread);
    }
    await store.saveLayout({ ...layout, archivedWorktrees: [...archived], linkedTabs: true });
  });
}
