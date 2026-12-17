import { moveTo } from "../shared/kanban";
import { isAside, type Thread, type Worktree } from "../shared/types";
import { exec } from "./children";
import { store } from "./data";
import { git } from "./git";
import { forgetPullRequests, repoPullRequests } from "./github";
import { liveProject, shownWorktrees } from "./state";
import { defaultBranchOf, worktreeChanged } from "./status";

/**
 * A task's life once it's started: when its agents last finished (its row's blue dot, till it's seen); written to again,
 * not done any more; and written to again once its pull request merged, going on on a new branch off the default branch's
 * newest, so its next pull request has only what's new (its earlier branches kept, Worktree.past, for its earlier pull
 * requests). GitHub takes no more commits on a merged pull request, and a squash-merged branch would bring its old
 * changes into the next one.
 */

/** An agent's reply ended. */
export function finished(threadId: string): Promise<void> {
  return store.update(threadId, (t) => void (t.finishedAt = Date.now())).catch(() => {});
}

/** The user wrote in a chat (not a side chat, nor a background agent's): its task's not done any more, nor shelved in the Backlog or Todo: in progress. */
export async function written(threadId: string): Promise<void> {
  const thread = await store.need(threadId);
  if (!isAside(thread)) await reopen(thread);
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
 * at work now (`replying`), its task's pull request merged meanwhile (its Swarm Manager merged it, or someone by hand), the
 * task goes on past it now, as it would as it's next written to.
 */
export async function turnEnded(threadId: string, replying: readonly string[]): Promise<void> {
  const thread = await store.thread(threadId);
  // A review runs in a temporary worktree. The Swarm Manager handles the task's pull request.
  if (!thread || isAside(thread) || thread.reviewRun || thread.role === "reviewer" || thread.worktreePath === null) return;
  forgetPullRequests();
  const going = new Set(replying);
  if ((await taskChats(thread)).some((t) => going.has(t.id))) return;
  await pastMerged(thread).catch((err: unknown) => console.error("couldn't go on past a merged pull request:", err));
}

/** Its task's chats: in its worktree or its branches' (a repository's), else linked to its own chat. */
async function taskChats(thread: Thread): Promise<Thread[]> {
  const [threads, layout] = await Promise.all([store.threads(), store.layout()]);
  if (thread.worktreePath === null) {
    const root = thread.taskId ?? thread.id;
    return threads.filter((t) => t.id === root || t.taskId === root);
  }
  const task = layout.branches[thread.worktreePath] ?? thread.worktreePath;
  return threads.filter((t) => t.worktreePath !== null && (t.worktreePath === task || layout.branches[t.worktreePath] === task));
}

async function reopen(thread: Thread): Promise<void> {
  for (const chat of await taskChats(thread)) {
    if (chat.doneAt || chat.canceledAt || chat.shelved) await store.update(chat.id, (t) => moveTo(t, "in_progress", Date.now()));
  }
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
  // The default branch as GitHub has it now (its merge in it): never asking for a password, never long.
  await exec("git", ["fetch", "--quiet", "origin", base], { cwd: repo, timeout: 20_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }).catch(() => null);
  const remote = await git(repo, "rev-parse", "--verify", "--quiet", `refs/remotes/origin/${base}`).then(() => true, () => false);
  const layout = await store.layout();
  const moveOn = async (w: Worktree & { branch: string }, from: string) => {
    const name = await freeName(repo, w.branch);
    // What's not committed goes along, as switching branches takes it.
    await git(w.path, "switch", "--quiet", "-c", name, from);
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
