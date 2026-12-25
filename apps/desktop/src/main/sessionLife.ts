import { chatFamily } from "../shared/newChat";
import { lookup, sessionIdOf, upOf } from "../shared/sessions";
import { isAside, isHiddenChat, type ThreadHead, type ThreadInfo, type Worktree } from "../shared/types";
import { cutOff } from "./agent/agents";
import { forgetBackgroundChat, noteBackgroundChat } from "./backgroundChats";
import { isBackgroundWorktree } from "./backgroundWorktrees";
import { store } from "./data";
import { archivedFrom, archiveFolder, deleteWorktree, filesTree, git, listWorktrees, moveWorktree, worktreesOf } from "./git";
import { serialized, sharePending } from "./layout";
import { forgetTask } from "./prReviews";
import { stopRepeating } from "./recurring";
import { editLayout, ownWorktrees, stopChat } from "./state";
import type { StoredProject } from "./store";
import { closeTerminal } from "./terminal";

/**
 * A session's life, its chats and the folders they work in apart (docs/design.md, Archive and Delete; the user's call, Dec 22:
 * where chats work is "completely independent and unrelated" to whose they are): chats archived, brought back or deleted
 * together, each with what goes with it (chatFamily: a session's own chat its tabs, and any chat its side chats, background
 * agents and the agents it started); then the folders they worked in that the app made (never a repository's own checkout,
 * nor one it didn't make), once no chat left works in one, with those it made off them that none works in.
 */

/** A project's folder, by the path its chats have for it (the one it goes back to, if it's archived). */
type Folder = { project: StoredProject; path: string };
type Place = Pick<ThreadHead, "projectId" | "worktreePath">;

/**
 * The folders `places` are, and those the app made off them (`layout.branches`, and off those), that the app made, but a
 * repository's own checkout, and that no chat `left` works in.
 */
async function foldersWith(places: readonly Place[], left: (chat: ThreadInfo) => boolean): Promise<Folder[]> {
  const [projects, threads, { branches }, own] = await Promise.all([store.projects(), store.threads(), store.layout(), ownWorktrees()]);
  const found = new Map<string, StoredProject>();
  for (const { projectId, worktreePath } of places) {
    const project = projects.find((p) => p.id === projectId && !!p.path);
    if (worktreePath !== null && project) found.set(worktreePath, project);
  }
  // Entries set as it's gone through are gone through too: those made off those made off them.
  for (const [at, project] of found) for (const [branch, from] of Object.entries(branches)) if (from === at && !found.has(branch)) found.set(branch, project);
  const used = (at: string) => threads.some((t) => t.worktreePath === at && !isHiddenChat(t) && left(t));
  return [...found].flatMap(([at, project]) => (own(at) && at !== project.path && !used(at) ? [{ project, path: at }] : []));
}

/** Folders by their projects, each project's in the order found. */
function byProject(folders: readonly Folder[]): [StoredProject, string[]][] {
  const grouped = new Map<string, [StoredProject, string[]]>();
  for (const { project, path } of folders) {
    const entry = grouped.get(project.id) ?? [project, []];
    entry[1].push(path);
    grouped.set(project.id, entry);
  }
  return [...grouped.values()];
}

/**
 * Each folder (where git has it, or in .archived beside it) moved into .archived, or back, and marked so by the path it goes
 * back to. On restore always start in .archived, even if a new worktree's taken the old one's place. Don't reopen the
 * session or clear its marks if any move back fails: the user can retry from Settings.
 */
export function moveFolders(project: StoredProject, paths: readonly string[], archived: boolean): Promise<void> {
  return serialized(async () => {
    const repo = project.path;
    if (paths.length === 0 || !repo) return;
    const folders = new Set((await worktreesOf(repo)).worktrees.map((w) => w.path));
    const home = paths.map((p) => archivedFrom(p) ?? p);
    if (archived) home.forEach(closeTerminal);
    for (const path of home) {
      const away = archiveFolder(path);
      const from = archived ? path : away;
      if (!folders.has(from)) continue; // Already there, including older archives that never moved.
      try {
        await moveWorktree(repo, from, archived ? away : path);
      } catch (err) {
        if (!archived || path === home[0]) throw err;
      }
    }
    const layout = await store.layout();
    const others = layout.archivedWorktrees.filter((p) => !home.includes(p));
    layout.archivedWorktrees = archived ? [...others, ...home] : others;
    await store.saveLayout(layout);
  });
}

const moveEach = async (folders: readonly Folder[], archived: boolean) => {
  for (const [project, paths] of byProject(folders)) await moveFolders(project, paths, archived);
};

/** Archived folders `places` are, and those the app made off them archived with them, that no chat works in. */
async function archivedFolders(places: readonly Place[]): Promise<Folder[]> {
  const [projects, threads, layout] = await Promise.all([store.projects(), store.threads(), store.layout()]);
  const archived = new Set(layout.archivedWorktrees);
  const found = new Map<string, StoredProject>();
  for (const { projectId, worktreePath } of places) {
    const project = projects.find((p) => p.id === projectId);
    if (worktreePath !== null && archived.has(worktreePath) && project) found.set(worktreePath, project);
  }
  const lone = (at: string) => archived.has(at) && !threads.some((t) => t.worktreePath === at);
  for (const [at, project] of found) for (const [branch, from] of Object.entries(layout.branches)) if (from === at && !found.has(branch) && lone(branch)) found.set(branch, project);
  return [...found].map(([path, project]) => ({ project, path }));
}

/** Chats archived or deleted, a child its parent waited on: its parent told, by a line (agent/agents.ts). Those that go with it, not. */
export async function toldOf(ids: readonly string[], how: "archived" | "deleted"): Promise<void> {
  for (const id of ids) {
    const thread = await store.thread(id);
    if (thread && !(thread.parentId && ids.includes(thread.parentId))) await cutOff(thread, how).catch((err: unknown) => console.error("An agent's parent couldn't be told of it:", err));
    else if (thread) forgetBackgroundChat(thread.id);
  }
}

/** `chat`, then the archived chats over it up its links, as far as an open one: the last, the highest. */
function closedOver<T extends ThreadInfo>(chat: T, byId: (id: string) => T | undefined): [T, ...T[]] {
  const over: [T, ...T[]] = [chat];
  const seen = new Set([chat.id]);
  for (let up = upOf(chat); up !== undefined && !seen.has(up); ) {
    const next = byId(up);
    if (!next?.archivedAt) break;
    seen.add(up);
    over.push(next);
    up = upOf(next);
  }
  return over;
}

/**
 * What archiving a chat takes, or bringing it back: it, with what goes with it. Back, a chat under one that's archived (an
 * agent, a side chat) brings the archived ones over it back, every one, however long ago each was archived, so it's never under
 * a closed one (it'd have no row); those archived with the highest of them come back too (not one closed before it).
 */
function archivingOf(threads: readonly ThreadInfo[], threadId: string, archived: boolean): ThreadInfo[] {
  const byId = lookup(threads);
  const asked = byId(threadId);
  if (!asked) throw new Error("Chat not found.");
  const over = archived ? [asked] : closedOver(asked, byId);
  const from = over.at(-1) ?? asked;
  const since = from.archivedAt ?? 0;
  const family = chatFamily(threads, from.id).flatMap((id) => byId(id) ?? []);
  return archived ? family : family.filter((t) => over.includes(t) || (t.archivedAt ?? 0) >= since);
}

/**
 * A chat archived, or brought back (`archived`), with what goes with it (archivingOf). Archived, the folders they work in that
 * no open chat works in then go into .archived first, their chats stopped first (none can move: nothing's archived). Back,
 * their folders first.
 */
export async function archiveChat(threadId: string, archived: boolean): Promise<void> {
  const chats = archivingOf(await store.threads(), threadId, archived);
  const ids = new Set(chats.map((t) => t.id));
  if (archived) {
    for (const t of chats) stopChat(t.id);
    await moveEach(await foldersWith(chats, (t) => !ids.has(t.id) && !t.archivedAt), true);
    await toldOf([...ids], "archived");
  } else await moveEach(await archivedFolders(chats), false);
  const now = Date.now();
  for (const t of chats) {
    const thread = await store.update(t.id, (c) => {
      if (archived) c.archivedAt ??= now;
      else delete c.archivedAt;
      return c;
    });
    if (!archived && thread.role === "background" && thread.parentId) noteBackgroundChat(thread.id, thread.parentId);
  }
}

/** The sessions working in a folder, by their own chats: those of the chats there, `open` ones, or archived ones. */
async function sessionsIn(folder: string, open: boolean): Promise<string[]> {
  const threads = await store.threads();
  const byId = lookup(threads);
  const there = threads.filter((t) => t.worktreePath === folder && !isAside(t) && !isHiddenChat(t) && !t.archivedAt === open);
  return [...new Set(there.map((t) => sessionIdOf(t, byId)))];
}

/**
 * A folder archived, or back, by its path: archived, the sessions working in it, each
 * whole (archiveChat), then it, if it's still out, with those the app made off it that no open chat works in. Back, it (where
 * it's given: in .archived, it goes back from there, or not at all if its place is taken), with those made off it that went
 * with it, then the sessions archived in it, each whole, and their folders.
 */
export async function archiveFolderOf(project: StoredProject, worktreePath: string, archived: boolean): Promise<void> {
  const home = archivedFrom(worktreePath) ?? worktreePath;
  if (archived) {
    for (const root of await sessionsIn(home, true)) await archiveChat(root, true);
    await moveEach(await foldersWith([{ projectId: project.id, worktreePath: home }], (t) => !t.archivedAt), true);
    return;
  }
  const lone = (await archivedFolders([{ projectId: project.id, worktreePath: home }])).map((f) => f.path).filter((p) => p !== home);
  await moveFolders(project, [worktreePath, ...lone], false);
  for (const root of await sessionsIn(home, false)) await archiveChat(root, false);
}

/** An archived session remembers its original path. Never delete another checkout that now occupies it. */
async function worktreeForRemoval(trees: Worktree[], path: string): Promise<Worktree | undefined> {
  const home = trees.find((w) => w.path === path);
  const archived = archiveFolder(path);
  const away = trees.find((w) => w.path === archived);
  if (!home || !away) return home ?? away;
  return (await store.layout()).archivedWorktrees.includes(path) ? away : home;
}

/** A folder that can be deleted (not a repository's own checkout), with its chats; an archived one as git lists it, in .archived. */
export async function deletable(projectId: string, worktreePath: string) {
  const project = (await store.projects()).find((p) => p.id === projectId);
  if (!project) throw new Error("Project not found.");
  const listed = project.path ? await worktreesOf(project.path) : null;
  const worktree = await worktreeForRemoval(listed?.worktrees ?? [], worktreePath);
  if (worktree?.isMain) throw new Error("The main worktree can't be deleted.");
  const chats = (await store.threads()).filter((t) => t.projectId === project.id && t.worktreePath === worktreePath);
  const label = worktree?.label ?? chats[0]?.worktreeLabel;
  // A late duplicate can arrive after cleanup. Only a successful Git listing and no chats prove it's gone.
  if (label === undefined && listed?.git) return null;
  if (label === undefined) throw new Error(NOT_FOUND);
  return { project, worktree, chats, label };
}

export const NOT_FOUND = "Worktree not found.";

/** A deleted folder's marks gone: its reviews, its archived mark, what says it was made off another, or others off it, and where its work started. */
async function forgetFolder(where: string, worktree: Worktree | undefined): Promise<void> {
  await forgetTask(where);
  const home = worktree ? archivedFrom(worktree.path) : null;
  const gone = (p: string) => p === where || p === home;
  await editLayout((layout) => {
    for (const [branch, from] of Object.entries(layout.branches)) if (gone(branch) || gone(from)) delete layout.branches[branch];
    for (const folder of Object.keys(layout.forks)) if (gone(folder)) delete layout.forks[folder];
    layout.archivedWorktrees = layout.archivedWorktrees.filter((p) => !gone(p));
  });
}

/**
 * A folder's worktree deleted, found where git has it (git's record of it and its branch too), and its marks once it's gone:
 * whether it is, and what went wrong. Shared by whoever asks at once (a chat being deleted, its session's Delete…, can both
 * reach the same branch): only one asks git.
 */
const removeFolder = sharePending(async (projectId: string, where: string): Promise<{ deleted: boolean; failure: Error | null }> => {
  const found = await deletable(projectId, where);
  if (!found) return { deleted: true, failure: null };
  const { project, worktree } = found;
  closeTerminal(where);
  const failure = worktree && project.path ? await deleteWorktree(project.path, worktree).then(() => null, (err: unknown) => (err instanceof Error ? err : new Error("Couldn’t delete the worktree."))) : null;
  const remaining = project.path ? await listWorktrees(project.path).catch(() => null) : [];
  const deleted = remaining !== null && !remaining.some((w) => w.path === (worktree?.path ?? where));
  if (deleted) await forgetFolder(where, worktree);
  return { deleted, failure };
});

/** Chats deleted, each with what goes with it, their parents told first; one that repeats, no longer. */
async function deleteAll(ids: readonly string[]): Promise<void> {
  const threads = await store.threads();
  const chats = ids.flatMap((id) => threads.find((t) => t.id === id) ?? []);
  await toldOf(ids, "deleted");
  for (const id of ids) {
    stopChat(id);
    await store.deleteThread(id);
  }
  await stopRepeating(chats);
}

/** `ids`, each with what goes with it: its family (chatFamily). */
const withFamilies = async (ids: readonly string[]) => {
  const threads = await store.threads();
  return [...new Set(ids.flatMap((id) => chatFamily(threads, id)))];
};

/** Folders deleted as best they can be; the first thing that went wrong thrown, once all are tried. */
async function removeAll(folders: readonly Folder[]): Promise<void> {
  let failure: unknown = null;
  for (const { project, path } of folders) {
    const removed = await removeFolder(project.id, path).catch((err: unknown) => ({ deleted: false, failure: err }));
    failure ??= removed.failure ?? (removed.deleted ? null : new Error(`Couldn’t delete the worktree at ${path}.`));
  }
  if (failure) throw failure instanceof Error ? failure : new Error("Couldn’t delete the worktree.");
}

/**
 * A folder deleted by its path: it first, then, once it's gone, its
 * chats (closed ones too), each with what goes with it, and the folders they worked in that no chat left works in.
 */
export const deleteFolder = sharePending(async (projectId: string, where: string): Promise<boolean> => {
  const found = await deletable(projectId, where);
  if (!found) return true;
  const ids = await withFamilies(found.chats.map((t) => t.id));
  const going = new Set(ids);
  const others = (await foldersWith(await placesOf(ids), (t) => !going.has(t.id))).filter((f) => f.path !== where);
  const { deleted, failure } = await removeFolder(projectId, where);
  if (deleted) await deleteAll(ids);
  if (failure) throw failure;
  if (deleted) await removeAll(others);
  return deleted;
});

const placesOf = async (ids: readonly string[]): Promise<ThreadInfo[]> => (await store.threads()).filter((t) => ids.includes(t.id));

/** What deleting takes, in words: its branch, if its folder goes; its chats; and the other folders that go with it. */
function deletionWords({ branch, chats, others }: { branch: string | null; chats: number; others: number }): string {
  const some = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);
  const has = [...(branch ? [`branch ${branch}`] : []), ...(chats ? [`its ${some(chats, "chat", "chats")}`] : []), ...(others ? [`its ${some(others, "agent’s branch", "agents’ branches")}`] : [])];
  const listed = has.length > 1 ? `${has.slice(0, -1).join(", ")} and ${has.at(-1)}` : (has[0] ?? "its folder");
  return `You're about to delete ${listed}. This can't be undone.`;
}

/** Deleting a folder by its path asks first: its branch, its chats, and the other folders that'd go with them. */
export async function folderDeletion(projectId: string, where: string): Promise<{ label: string; detail: string }> {
  const found = await deletable(projectId, where);
  if (!found) throw new Error(NOT_FOUND);
  const { worktree, chats, label } = found;
  const ids = await withFamilies(chats.map((t) => t.id));
  const others = (await foldersWith(await placesOf(ids), (t) => !ids.includes(t.id))).filter((f) => f.path !== where).length;
  return { label, detail: deletionWords({ branch: worktree?.branch ?? null, chats: chats.length, others }) };
}

/** What deleting a session takes (its row's Delete…): its chats, each with what goes with it, and the folders that'd go with them. */
async function sessionGoing(threadId: string) {
  const ids = await withFamilies([threadId]);
  const places = await placesOf(ids);
  const folders = await foldersWith(places, (t) => !ids.includes(t.id));
  return { ids, places, folders };
}

async function branchOf({ project, path }: Folder): Promise<string | null> {
  if (!project.path) return null;
  const { worktrees } = await worktreesOf(project.path);
  return (await worktreeForRemoval(worktrees, path))?.branch ?? null;
}

/** Count earlier closed chats too, including the private worktrees removed separately by forgetBackgroundWorktrees. */
async function archivedDeletion(places: ThreadInfo[], folders: Folder[]): Promise<string> {
  const sides = places.filter((t) => t.role === "side").length;
  const agents = places.filter((t) => t.role === "background");
  const count = (n: number, name: string) => n && `${n} ${name}${n === 1 ? "" : "s"}`;
  const included = [count(sides, "side chat"), count(agents.length, "background agent")].filter(Boolean).join(" and ");
  const total = places.length === 1 ? "its chat" : `its ${places.length} chats`;
  const chats = included ? `${total} (including ${included})` : total;
  const trees = new Set(folders.map((f) => f.path));
  for (const { worktreePath } of agents) if (worktreePath && isBackgroundWorktree(worktreePath)) trees.add(worktreePath);
  if (!trees.size) return `Deletes ${chats}. No worktrees will be deleted. Can’t be undone.`;
  const warning = "including uncommitted changes. Can’t be undone.";
  if (trees.size > 1) return `Deletes ${chats}, ${trees.size} worktrees and their local branches, ${warning}`;
  if (!folders[0]) return `Deletes ${chats} and the background agent’s worktree and local branch, ${warning}`;
  const branch = await branchOf(folders[0]);
  if (branch) return `Deletes ${chats}, the worktree and local branch ${branch}, ${warning}`;
  return `Deletes ${chats} and the worktree, ${warning}`;
}

/** Deleting a session asks first: its own chat's branch, if its folder goes; its chats (its own and its tabs); the other folders that go. */
export async function sessionDeletion(threadId: string): Promise<{ detail: string; paths: string[] }> {
  const root = await store.need(threadId);
  const { places, folders } = await sessionGoing(threadId);
  const paths = folders.map((f) => f.path);
  const own = folders.find((f) => f.path === root.worktreePath);
  if (root.archivedAt) return { detail: await archivedDeletion(places, folders), paths };
  const branch = own ? await branchOf(own) : null;
  const chats = places.filter((t) => !isAside(t) && !isHiddenChat(t)).length;
  return { detail: deletionWords({ branch, chats, others: folders.length - (own ? 1 : 0) }), paths };
}

/** Keep the archived session in Settings until its folders are gone, so a failed deletion can be retried. An open
 * session still has to stop its agents and remove their chats first. */
export async function deleteSession(threadId: string): Promise<void> {
  const { ids, places, folders } = await sessionGoing(threadId);
  const archived = places.every((t) => t.archivedAt);
  if (archived) await removeAll(folders);
  await deleteAll(ids);
  if (!archived) await removeAll(folders);
}

/**
 * A chat deleted (a closed chat's Delete), its parent told: it, with what goes with it; then the folders they
 * worked in that no chat left works in and that have nothing of their own: each made off another (a tab's branch), with no
 * commit that one hasn't and its files as that one's are (it starts with them; that one changed since, it's kept).
 */
export async function deleteChat(threadId: string): Promise<void> {
  const ids = await withFamilies([threadId]);
  const places = await placesOf(ids);
  await deleteAll(ids);
  const { branches } = await store.layout();
  const unused = [];
  for (const folder of await foldersWith(places, () => true)) {
    const from = branches[folder.path];
    const label = places.find((t) => t.worktreePath === folder.path)?.worktreeLabel;
    const branch = from && (label || (await worktreesOf(folder.path).catch(() => null))?.worktrees.find((w) => w.path === folder.path)?.branch);
    if (!from || !branch) continue;
    const [ahead, its, base] = await Promise.all([git(from, "rev-list", "--count", `HEAD..${branch}`), filesTree(folder.path), filesTree(from)]).catch(() => ["1", "", ""]);
    if (Number(ahead.trim()) === 0 && its === base) unused.push(folder);
  }
  await removeAll(unused);
}
