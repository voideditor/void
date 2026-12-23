import { isAside, type Thread, type ThreadHead, type ThreadInfo, type Worktree } from "../shared/types";
import { store } from "./data";
import { createWorktree, git, hasCommit, renameBranch, slowGit, worktreesOf } from "./git";
import { forgetPullRequests, repoPullRequests } from "./github";
import { branchName } from "./messages";
import { serialized } from "./layout";
import { liveProject, shownWorktrees } from "./state";
import { defaultBranchOf, fetchMergeBranch, worktreeChanged } from "./status";

/**
 * A task's life once it's started: its branch named after it once the model's named it; when its agents last finished (its
 * row's blue dot, till it's seen); written to, nowhere else on its board (where its Status put it, the user's alone: the
 * user's call, Dec 18, running agents "shouldnt automatically bring them anywhere"); and written to again once its pull
 * request merged, going on on a new branch off the default branch's newest, so its next pull request has only what's new
 * (its earlier branches kept, Worktree.past, for its earlier pull requests). GitHub takes no more commits on a merged pull
 * request, and a squash-merged branch would bring its old changes into the next one.
 */

/** A task's own new branch, off the chosen branch's commit or the checkout's HEAD. Without either (a plain folder), the folder itself. */
export async function newWorktree(repo: string, name: string, baseBranch?: string): Promise<Worktree> {
  const head = await hasCommit(repo);
  if (head || baseBranch !== undefined) {
    const start = baseBranch === undefined ? {} : { base: await fetchMergeBranch(repo, baseBranch, "new-task") };
    // The copy-on-write tool needs a source HEAD even when starting from another branch.
    return createWorktree(repo, branchName(name), await store.worktreesFolder(), { ...start, mode: head ? await store.worktreeMode() : "git" });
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
 * asked it, whose report goes to that one (agent/agents.ts settleOwed, after this). Read before its report clears `owed`.
 */
export function finished(threadId: string): Promise<void> {
  return store
    .update(threadId, (t) => {
      if (!t.owed) t.finishedAt = Date.now();
    })
    .catch(() => {});
}

/**
 * Once, as each tab came to be new to you on its own (renderer/sessionState.ts; before, a session's chats were seen together,
 * as any of them was shown): each agent's chat seen as far as its session was, so what was read then stays read.
 */
export async function seenByTab(): Promise<void> {
  if ((await store.layout()).seenByTab) return;
  const [threads, { branches }] = await Promise.all([store.threads(), store.layout()]);
  const taskOf = (path: string) => branches[path] ?? path;
  // Its session's chats: those linked to its own chat; or in a repository, its task's worktree's and its branches'.
  const sessionOf = (agent: ThreadInfo) =>
    threads.filter((t) => (agent.taskId ? t.id === agent.taskId || t.taskId === agent.taskId : t.worktreePath !== null && agent.worktreePath !== null && taskOf(t.worktreePath) === taskOf(agent.worktreePath)));
  for (const agent of threads) {
    const finished = agent.finishedAt ?? 0;
    if (agent.role !== "agent" || finished <= (agent.seenAt ?? 0)) continue;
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
 * A task's chat's reply ended: it may have opened or merged a pull request, so they're read again. None of its task's chats
 * at work now (`replying`), its task's pull request merged meanwhile (its Main agent merged it, or someone by hand), the
 * task goes on past it now, as it would as it's next written to.
 */
export async function turnEnded(threadId: string, replying: readonly string[]): Promise<void> {
  const thread = await store.thread(threadId);
  // A review runs in a temporary worktree. The Main agent handles the task's pull request.
  if (!thread || isAside(thread) || thread.reviewRun || thread.role === "reviewer" || thread.worktreePath === null) return;
  forgetPullRequests();
  const going = new Set(replying);
  if ((await taskChats(thread)).some((t) => going.has(t.id))) return;
  await pastMerged(thread).catch((err: unknown) => console.error("couldn't go on past a merged pull request:", err));
}

/** Its task's chats: in its worktree or its branches' (a repository's), else linked to its own chat. */
async function taskChats(thread: ThreadHead): Promise<ThreadInfo[]> {
  const [threads, layout] = await Promise.all([store.threads(), store.layout()]);
  if (thread.worktreePath === null) {
    const root = thread.taskId ?? thread.id;
    return threads.filter((t) => t.id === root || t.taskId === root);
  }
  const task = layout.branches[thread.worktreePath] ?? thread.worktreePath;
  return threads.filter((t) => t.worktreePath !== null && (t.worktreePath === task || layout.branches[t.worktreePath] === task));
}

/** Its task's worktree, on a branch of its own whose newest pull request merged, and what going on from it takes. */
async function mergedTask(thread: Thread) {
  const project = thread.worktreePath === null ? null : await liveProject(thread.projectId);
  const repo = project?.path;
  if (!project || !repo) return null;
  const worktrees = await shownWorktrees(project);
  const here = worktrees.find((w) => w.path === thread.worktreePath);
  const task = worktrees.find((w) => w.path === (here?.task ?? here?.path));
  const [base, prs] = await Promise.all([defaultBranchOf(repo), repoPullRequests(repo)]);
  const branch = task?.branch;
  if (!task || !branch || !base || branch === base) return null;
  return prs.find((pr) => pr.headRefName === branch)?.state === "MERGED" ? { repo, worktrees, task: { ...task, branch }, base } : null;
}

/** Its task's pull request merged: its worktree on a new branch off the default branch's newest, its agents' off that. */
async function pastMerged(thread: Thread): Promise<void> {
  const merged = await mergedTask(thread);
  if (!merged) return;
  const { repo, worktrees, task, base } = merged;
  // Include the merge on origin, falling back to the locally known base when offline.
  await fetchMergeBranch(repo, base, "refresh").catch(() => null);
  const remote = await git(repo, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${base}`).then(() => true, () => false);
  const layout = await store.layout();
  const moveOn = async (w: Worktree & { branch: string }, from: string) => {
    const name = await freeName(repo, w.branch);
    // What's not committed goes along, as switching branches takes it.
    await slowGit(w.path, "switch", "--quiet", "-c", name, from);
    layout.pastBranches[w.path] = [...(layout.pastBranches[w.path] ?? []), w.branch];
    worktreeChanged(w.path);
    return name;
  };
  const onto = await moveOn(task, remote ? `origin/${base}` : base);
  // Its agents' branches with nothing of their own left out of it (all in its old branch, nothing not committed): off its new one.
  for (const agent of worktrees) {
    if (agent.task !== task.path || !agent.branch) continue;
    const taken = await git(repo, "merge-base", "--is-ancestor", agent.branch, task.branch).then(() => true, () => false);
    const clean = (await git(agent.path, "status", "--porcelain").catch(() => "?")).trim() === "";
    if (taken && clean) await moveOn({ ...agent, branch: agent.branch }, onto).catch(() => "");
  }
  await store.saveLayout(layout);
  forgetPullRequests();
}

/** `billing-page` -> `billing-page-2`, `billing-page-2` -> `billing-page-3`: the first not taken here or on its remote. */
async function freeName(repo: string, branch: string): Promise<string> {
  const numbered = /^(.*)-(\d+)$/.exec(branch);
  const stem = numbered?.[1] ?? branch;
  const taken = (name: string) => git(repo, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`).then(() => true, () => git(repo, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${name}`).then(() => true, () => false));
  for (let n = numbered ? Number(numbered[2]) + 1 : 2; ; n++) if (!(await taken(`${stem}-${n}`))) return `${stem}-${n}`;
}
