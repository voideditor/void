import { isAgent, lookup, sessionIdOf } from "../shared/sessions";
import { isAside, type Thread, type ThreadHead, type ThreadInfo, type Worktree } from "../shared/types";
import { store } from "./data";
import { fetchBranch, goneFromOrigin, newestOf, repoDefaultBranch } from "./branches";
import { createWorktree, git, hasCommit, renameBranch, slowGit, worktreesOf } from "./git";
import { forgetPullRequests, repoPullRequests } from "./github";
import { branchName } from "../shared/newChat";
import { branchAt, forkOf, keepFork } from "./forks";
import { serialized } from "./layout";
import { editLayout, liveProject, shownWorktrees } from "./state";
import { worktreeChanged } from "./status";

/**
 * A task's life once it's started: its branch named after it once the model's named it; when its agents last finished (its
 * row's blue dot, till it's seen); written to, nowhere else on its board (where its Status put it, the user's alone: the
 * user's call, Dec 18, running agents "shouldnt automatically bring them anywhere"); and written to again once its pull
 * request merged, going on on a new branch off the newest of the one it was merged into, so its next pull request has only what's new
 * (its earlier branches kept, Worktree.past, for its earlier pull requests). GitHub takes no more commits on a merged pull
 * request, and a squash-merged branch would bring its old changes into the next one.
 */

/**
 * A task's own new branch, off the newest of the branch picked, else of the one the project's folder is on (branches.ts
 * newestOf); with that on none, off its commit. Without a commit either (a plain folder), the folder itself.
 */
export async function newWorktree(repo: string, name: string, baseBranch?: string, chatId?: string): Promise<Worktree> {
  const head = await hasCommit(repo);
  if (head || baseBranch !== undefined) {
    const branch = baseBranch ?? (await branchAt(repo));
    const start = branch === null ? {} : { base: await newestOf(repo, branch) };
    // The copy-on-write tool needs a source HEAD even when starting from another branch.
    // A new task's on the branch its chat's named from its first frame (`chatId`'s: shared/newChat.ts branchName).
    const made = await createWorktree(repo, branchName(name, chatId), await store.worktreesFolder(), { ...start, mode: head ? await store.worktreeMode() : "git" });
    // Its work starts here, off that branch (forks.ts).
    await keepFork(made.path, await forkOf(made.path, branch));
    return made;
  }
  const worktree = (await worktreesOf(repo)).worktrees.find((w) => w.isMain);
  if (!worktree) throw new Error("Worktree not found.");
  return worktree;
}

/**
 * A new task's worktree, made at once on a branch named after its first line (newWorktree): that branch named after
 * the model's name for the task, `name`, as soon as the task has it, and its chats there with it (the page told by the caller,
 * with the task's name, once). Left as it was if it's switched or pushed meanwhile (git.ts renameBranch). Its commits and
 * files are as they were: nothing of it to read again.
 */
export async function nameBranch(worktree: Worktree, name: string): Promise<void> {
  const named = await renameBranch(worktree, branchName(name));
  if (!named) return;
  const chats = (await store.threads()).filter((t) => t.worktreePath === worktree.path && t.worktreeLabel === worktree.label);
  for (const chat of chats) await store.update(chat.id, (t) => void (t.worktreeLabel = named.label)).catch(() => {});
}

/**
 * An agent's reply ended: new to you (its tab's blue dot, so its session's row's), unless it was a turn it owed the agent that
 * asked it, whose report goes to that one (agent/agents.ts settleOwed, after this). Read before its report clears `owed`. Whether it was.
 */
export function finished(threadId: string): Promise<boolean> {
  return store
    .update(threadId, (t) => {
      if (t.owed === true) return false;
      t.finishedAt = Date.now();
      return true;
    })
    .catch(() => false);
}

/**
 * Once, as each tab came to be new to you on its own (shared/sessionState.ts; before, a session's chats were seen together,
 * as any of them was shown): each agent's chat seen as far as its session was, so what was read then stays read.
 */
export async function seenByTab(): Promise<void> {
  if ((await store.layout()).seenByTab) return;
  const threads = await store.threads();
  const byId = lookup(threads);
  // Its session's chats, by their links (linkTabs.ts made them first).
  const sessionOf = (agent: ThreadInfo) => {
    const root = sessionIdOf(agent, byId);
    return threads.filter((t) => sessionIdOf(t, byId) === root);
  };
  for (const agent of threads) {
    const finished = agent.finishedAt ?? 0;
    if (!isAgent(agent) || finished <= (agent.seenAt ?? 0)) continue;
    const upTo = Math.max(0, ...sessionOf(agent).map((t) => t.seenAt ?? 0));
    if (finished <= upTo) await store.update(agent.id, (t) => void (t.seenAt = upTo)).catch(() => {});
  }
  await serialized(async () => store.saveLayout({ ...(await store.layout()), seenByTab: true }));
}

/**
 * A chat about to be written to whose task's pull request the page has seen merged (its status): its task goes on past it.
 * Asked by the page, which knows, so no other message waits on GitHub.
 */
export async function goOnPastMerge(threadId: string): Promise<void> {
  const thread = await store.need(threadId);
  if (!isAside(thread)) await pastMerged(thread).catch((err: unknown) => console.error("couldn't go on past a merged pull request:", err));
}

/**
 * A task's chat's reply ended: it may have opened or merged a pull request (its own, or another task's), so they're read again
 * wherever its project's rows show, its project the one shown or not. None of its task's chats at work now (`replying`), its
 * task's pull request merged meanwhile (its Main agent merged it, or someone by hand), the task goes on past it now, as it
 * would as it's next written to.
 */
export async function turnEnded(threadId: string, replying: readonly string[]): Promise<void> {
  const thread = await store.thread(threadId);
  // A review runs in a temporary worktree. The Main agent handles the task's pull request.
  if (!thread || isAside(thread) || thread.reviewRun || thread.role === "reviewer" || thread.worktreePath === null) return;
  forgetPullRequests();
  worktreeChanged(thread.worktreePath);
  const going = new Set(replying);
  if ((await taskChats(thread)).some((t) => going.has(t.id))) return;
  await pastMerged(thread).catch((err: unknown) => console.error("couldn't go on past a merged pull request:", err));
}

/** Its session's chats, by their links (shared/sessions.ts), wherever each works; and its own chat. */
async function sessionChats(thread: ThreadHead) {
  const threads = await store.threads();
  const byId = lookup(threads);
  const root = sessionIdOf(thread, byId);
  return { root: byId(root) ?? thread, chats: threads.filter((t) => sessionIdOf(t, byId) === root), all: threads };
}

const taskChats = async (thread: ThreadHead): Promise<ThreadInfo[]> => (await sessionChats(thread)).chats;

/**
 * Its session's own chat's worktree, on a branch of its own whose newest pull request merged, and what going on from it
 * takes: its tabs' worktrees too, each one only its session's chats work in.
 */
async function mergedTask(thread: Thread) {
  const { root, chats, all } = await sessionChats(thread);
  const project = root.worktreePath === null ? null : await liveProject(root.projectId);
  const repo = project?.path;
  if (!project || !repo) return null;
  const worktrees = await shownWorktrees(project);
  const task = worktrees.find((w) => w.path === root.worktreePath);
  const [main, prs] = await Promise.all([repoDefaultBranch(repo), repoPullRequests(repo)]);
  const branch = task?.branch;
  if (!task || !branch || !main || branch === main) return null;
  const pr = prs.find((p) => p.headRefName === branch);
  if (pr?.state !== "MERGED") return null;
  const ours = new Set(chats.map((t) => t.id));
  const tabs = worktrees.filter((w) => w.path !== task.path && chats.some((t) => t.worktreePath === w.path) && all.every((t) => t.worktreePath !== w.path || ours.has(t.id)));
  return { repo, tabs, task: { ...task, branch }, into: pr.baseRefName || main, main };
}

/** Its session's pull request merged: its own chat's worktree on a new branch off the newest of the one it was merged into, its tabs' off that. */
async function pastMerged(thread: Thread): Promise<void> {
  const merged = await mergedTask(thread);
  if (!merged) return;
  const { repo, tabs, task, into, main } = merged;
  // As origin has it, the merge in it; offline, as it last was here. Gone from there since (another pull request's branch, merged
  // too), the default one.
  const gone = !(await fetchBranch(repo, into)) && (await goneFromOrigin(repo, into));
  const base = gone ? main : into;
  if (gone) await fetchBranch(repo, main);
  const remote = await git(repo, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${base}`).then(() => true, () => false);
  const moveOn = async (w: Worktree & { branch: string }, from: string, off: string) => {
    const name = await freeName(repo, w.branch);
    // Kept as its own before it's left: read in between, its row would have neither its pushes nor its pull requests.
    await editLayout((layout) => void (layout.pastBranches[w.path] = [...new Set([...(layout.pastBranches[w.path] ?? []), w.branch])]));
    // What's not committed goes along, as switching branches takes it.
    await slowGit(w.path, "switch", "--quiet", "-c", name, from);
    // Its work starts over there, off `off` (forks.ts): what went along, its own still.
    await keepFork(w.path, await forkOf(w.path, off));
    worktreeChanged(w.path);
    return name;
  };
  const onto = await moveOn(task, remote ? `origin/${base}` : base, base);
  // Its tabs' branches with nothing of their own left out of it (all in its old branch, nothing not committed): off its new one.
  for (const agent of tabs) {
    if (!agent.branch) continue;
    const taken = await git(repo, "merge-base", "--is-ancestor", agent.branch, task.branch).then(() => true, () => false);
    const clean = (await git(agent.path, "status", "--porcelain").catch(() => "?")).trim() === "";
    if (taken && clean) await moveOn({ ...agent, branch: agent.branch }, onto, onto).catch(() => "");
  }
  forgetPullRequests();
}

/** `billing-page` -> `billing-page-2`, `billing-page-2` -> `billing-page-3`: the first not taken here or on its remote. */
async function freeName(repo: string, branch: string): Promise<string> {
  const numbered = /^(.*)-(\d+)$/.exec(branch);
  const stem = numbered?.[1] ?? branch;
  const taken = (name: string) => git(repo, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`).then(() => true, () => git(repo, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`).then(() => true, () => false));
  for (let n = numbered ? Number(numbered[2]) + 1 : 2; ; n++) if (!(await taken(`${stem}-${n}`))) return `${stem}-${n}`;
}
