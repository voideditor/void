import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { isAside, isHiddenChat, type RepoReviewer, type Review, type ReviewRun, type Thread, type Worktree } from "../shared/types";
import { reply } from "./ai";
import { dataFile, store } from "./data";
import { createWorktree, deleteWorktree, git } from "./git";
import { emit, type Handlers } from "./ipc";
import { branchName, userMessage } from "./messages";
import * as repoReviewers from "./repoReviewers";
import * as reviewRuns from "./reviewRuns";
import { runReviewers } from "./reviewers";
import { shownWorktrees, stopChat } from "./state";
import { branchRefs, commitFiles, defaultBranchOf } from "./status";
import type { StoredProject } from "./store";

const checks = process.argv.includes("--mock-ai");

/**
 * PR reviews here (docs/design.md, PR reviewers): a task's commits asked to be reviewed (its Review's round, or its swarm's
 * run_reviewers) are each reviewed by each of its project's reviewers that run here, once (reviewRuns.reviewed): newest
 * first, two at a time across the app. A task's commits are its chats' branches' own (those each one's branch has and the
 * branch it came from hasn't, merges aside); with Interrupt PR reviewers at Cancel (Settings › Toggles; so at first), only
 * each branch's newest is asked, a review whose branch has moved on is stopped, canceled, and one asked whose branch moved
 * on before it began is canceled, never started. A review: in a worktree of its own at the commit, a review chat there,
 * told the commit and the files it changed, the app's own reply; its verdict its run's (reviewRuns.ts); its worktree goes
 * once it's done.
 */
const EVERY = (checks && Number(process.env.VOID_REVIEW_EVERY_MS)) || 5000;
const AT_ONCE = 2;

type Commit = ReviewRun["commit"] & { at: number };
/** A commit asked to be reviewed, on `branch`, the branch of a task's chat's `worktree` (`bases`: the refs whose commits aren't its). */
type Asked = { projectId: string; repo: string; task: string; worktree: string; branch: string; bases: string[]; commit: Commit };

/** The commits asked to be reviewed, by sha: each of its project's reviewers reviews each once, one added since too. */
const wanted = new Map<string, Asked>();
/** Each review going's commit as it was asked (its branch, and the refs whose commits aren't its): a newer one there makes it stale. */
const placeOf = new Map<string, Asked>();
/** Reviews being begun: one's stopped once it's begun (its worktree made, its reply going), not before. */
const beginning = new Map<string, Promise<void>>();
/** The reviews ended, or ending, since the app opened: each is ended once, by whatever claims it first. */
const claimed = new Set<string>();

function claim(run: ReviewRun): boolean {
  if (claimed.has(run.id)) return false;
  claimed.add(run.id);
  return true;
}

/** Settings › Toggles' Interrupt PR reviewers, Cancel or Don’t cancel (pr-reviews.json): Cancel unless it's set otherwise. */
const settings = dataFile<{ cancelStale?: boolean }>("pr-reviews.json", () => ({}));
const cancelsStale = async (): Promise<boolean> => (await settings.read()).cancelStale !== false;

export const prReviewHandlers = {
  getCancelStaleReviews: cancelsStale,
  setCancelStaleReviews: async (on) => (await settings.change((saved) => ({ ...saved, cancelStale: on }))).cancelStale !== false,
} satisfies Partial<Handlers>;

/** What's told of each review done (its task's worktree): its Review's round may be over (ship.ts). */
const verdictListeners: ((task: string) => void)[] = [];
export const onVerdict = (listener: (task: string) => void): void => void verdictListeners.push(listener);

/** A project's chats' worktrees on a branch (not a review's, nor a side chat's or a background agent's), each with its task and the refs whose commits aren't its. */
async function placesOf(project: StoredProject, repo: string): Promise<{ worktree: string; branch: string; task: string; bases: string[] }[]> {
  const defaultBranch = await defaultBranchOf(repo);
  if (!defaultBranch) return [];
  const [worktrees, threads] = await Promise.all([shownWorktrees(project), store.threads()]);
  const withChats = new Set(threads.flatMap((t) => (t.worktreePath && !isHiddenChat(t) && !t.archivedAt && !isAside(t) ? [t.worktreePath] : [])));
  return worktrees.flatMap((w) => {
    if (!withChats.has(w.path) || !w.branch) return [];
    const task = worktrees.find((t) => t.path === w.task);
    const bases = [...new Set([task?.branch ?? defaultBranch, defaultBranch])].flatMap((b) => [`refs/heads/${b}`, `refs/remotes/origin/${b}`]);
    return [{ worktree: w.path, branch: w.branch, task: task?.path ?? w.path, bases }];
  });
}

/** The commits, not merges, that `head` has and none of `bases` has, newest first; none, with no history in common with the first. */
async function ownCommits(repo: string, head: string, [first, ...others]: string[]): Promise<Commit[]> {
  const related = first !== undefined && (await git(repo, "merge-base", head, first).then(() => true, () => false));
  const out = related ? await git(repo, "log", "--no-merges", "--format=%H%x1f%s%x1f%ct%x1e", head, "--not", first, ...others, "--").catch(() => "") : "";
  return out.split("\x1e").flatMap((record) => {
    const [sha = "", subject = "", at = ""] = record.trim().split("\x1f");
    return sha ? [{ sha, subject, at: Number(at) * 1000 }] : [];
  });
}

/** A task's commits asked of its project's reviewers: each of its chats' branches' (its own and its agents'), all or each's newest. */
async function askTask(project: StoredProject, task: string): Promise<void> {
  const repo = project.path;
  const reviewers = repo ? await repoReviewers.localOf(project.id) : [];
  if (!repo || reviewers.length === 0) return;
  const [newestOnly, refs] = await Promise.all([cancelsStale(), branchRefs(repo)]);
  for (const place of (await placesOf(project, repo)).filter((p) => p.task === task)) {
    const bases = place.bases.filter((ref) => refs.has(ref));
    const commits = await ownCommits(repo, `refs/heads/${place.branch}`, bases);
    for (const commit of newestOnly ? commits.slice(0, 1) : commits) wanted.set(commit.sha, { projectId: project.id, repo, task, worktree: place.worktree, branch: place.branch, bases, commit });
  }
  void look();
}

/** A task's commits asked of its project's reviewers, for its Review's round (reviewLoop.ts). */
export async function askBots(projectId: string, task: string): Promise<void> {
  const project = (await store.projects()).find((p) => p.id === projectId && !p.removedAt);
  if (project) await askTask(project, task);
}

/** Its project's reviewers named, on a commit: whether any's yet to give its verdict (asked and not begun, or going), and each verdict given. */
export async function botVerdicts(projectId: string, sha: string, names: string[]): Promise<{ going: boolean; verdicts: { name: string; review: Review }[] }> {
  const reviewers = (await repoReviewers.localOf(projectId)).filter((r) => names.includes(r.name));
  const runs = await reviewRuns.list();
  const all = reviewers.map((r) => ({ name: r.name, review: runs.find((run) => run.reviewerId === r.id && run.commit.sha === sha)?.review }));
  return { going: wanted.has(sha) && all.some((v) => !v.review || v.review.state === "running"), verdicts: all.flatMap((v) => (v.review ? [{ name: v.name, review: v.review }] : [])) };
}

/** From now on; what was being reviewed as the app last quit, settled first. */
export function startPrReviews(): void {
  void settleLeft()
    .catch((err: unknown) => console.error("couldn't settle the reviews left going:", err))
    .finally(() => setInterval(() => void look(), EVERY));
}

/** What's due started, as there's room (lookOnce); asked for again while it looks, it looks again once it's done. */
let asked = 0;
let looking = false;
// For the checks (--mock-ai): how often it looks (VOID_REVIEW_EVERY_MS), and the looks done so far, so one can wait for a
// whole look after what it changed (nothing else says a look that found nothing due is done).
declare global {
  var reviewLooks: number | undefined;
}
async function look(): Promise<void> {
  asked++;
  if (looking) return;
  looking = true;
  for (let done = 0; done < asked; ) {
    done = asked;
    await lookOnce().catch((err: unknown) => console.error("couldn't look for commits to review:", err));
    if (checks) globalThis.reviewLooks = (globalThis.reviewLooks ?? 0) + 1;
  }
  looking = false;
}

/** A branch's newest own commit (not a merge), as the reviews take it. */
const newestOf = async (a: Asked): Promise<string | undefined> => (await ownCommits(a.repo, `refs/heads/${a.branch}`, a.bases))[0]?.sha;

/** A review going stale (Cancel stale on): its branch's newest own commit is another one now. */
const isStale = async (run: ReviewRun): Promise<boolean> => {
  const place = placeOf.get(run.id);
  const newest = place && (await newestOf(place));
  return newest !== undefined && newest !== run.commit.sha;
};

/**
 * The commits asked, on a branch a chat's still on: those due now, newest first (Cancel stale on, each its branch's newest
 * own commit), and those whose branch has gone on past them (`passed`).
 */
async function dueNow(newestOnly: boolean): Promise<{ due: Asked[]; passed: Asked[] }> {
  const live = new Set((await store.threads()).flatMap((t) => (t.worktreePath && !t.archivedAt && !t.reviewRun ? [t.worktreePath] : [])));
  // Each branch's newest read once a look.
  const newest = new Map<string, Promise<string | undefined>>();
  const newestOnce = (a: Asked) => {
    const key = `${a.repo}\n${a.branch}`;
    if (!newest.has(key)) newest.set(key, newestOf(a));
    return newest.get(key);
  };
  const shown = [...wanted.values()].filter((a) => live.has(a.worktree));
  // Each one's branch's newest own commit (Cancel stale on): it, another (its branch gone on past it), or none.
  const tops = await Promise.all(shown.map(async (a) => (newestOnly ? newestOnce(a) : a.commit.sha)));
  const due = shown.filter((a, i) => tops[i] === a.commit.sha).sort((a, b) => b.commit.at - a.commit.at);
  return { due, passed: shown.filter((a, i) => tops[i] !== undefined && tops[i] !== a.commit.sha) };
}

/**
 * Stale reviews stopped first, and those of the commits passed over before they began canceled; then each due commit's
 * reviewers that haven't, newest first, as many as there's room for (each run made first).
 */
async function lookOnce(): Promise<void> {
  const newestOnly = await cancelsStale();
  const going = async () => (await reviewRuns.list()).filter((r) => r.review.state === "running");
  if (newestOnly) for (const run of await going()) if (await isStale(run)) await stop(run, { state: "canceled" });
  const taken = await reviewRuns.reviewed(await reviewRuns.list());
  const { due, passed } = await dueNow(newestOnly);
  for (const asked of passed) await cancelUnbegun(asked, taken);
  let room = AT_ONCE - (await going()).length;
  for (const asked of due) {
    for (const reviewer of await repoReviewers.localOf(asked.projectId)) {
      const key = reviewRuns.keyOf(reviewer.id, asked.commit.sha);
      if (room <= 0 || taken.has(key)) continue;
      taken.add(key);
      room--;
      await start(asked, reviewer);
    }
  }
}

/**
 * A commit asked whose branch went on past it before its reviewers began: each one's run canceled, never started (no chat),
 * and its task told, as of a review done: its Review's round would otherwise wait on it (reviewLoop.ts).
 */
async function cancelUnbegun(asked: Asked, taken: Set<string>): Promise<void> {
  const left = (await repoReviewers.localOf(asked.projectId)).filter((r) => !taken.has(reviewRuns.keyOf(r.id, asked.commit.sha)));
  if (left.length === 0) return;
  await reviewRuns.add(...left.map((reviewer) => runOf(asked, reviewer, { state: "canceled" })));
  emit("state:changed");
  for (const listener of verdictListeners) listener(asked.task);
}

/** A reviewer's run of an asked commit, as it starts (going), or as it's canceled before it began. */
const runOf = ({ projectId, task, commit }: Asked, reviewer: RepoReviewer, review: Review): ReviewRun => ({ id: randomUUID(), reviewerId: reviewer.id, reviewer: reviewer.name, projectId, task, commit: { sha: commit.sha, subject: commit.subject }, review, at: Date.now(), chat: randomUUID() });

/** Its run made at once (so it's never started twice), then the rest of it as it can be. */
async function start(asked: Asked, reviewer: RepoReviewer): Promise<void> {
  const { repo, commit } = asked;
  const run = runOf(asked, reviewer, { state: "running" });
  await reviewRuns.add(run);
  placeOf.set(run.id, asked);
  // Not stateChanged: a review opens or merges no pull request, so the ones known stay so.
  emit("state:changed");
  const begun = begin(repo, run, reviewer)
    .catch((err: unknown) => console.error(`couldn't end the review of ${commit.sha}:`, err))
    .finally(() => beginning.delete(run.id));
  beginning.set(run.id, begun);
}

/** Its worktree checked out at the commit, its chat there told the commit and its files, and its reply; if any of it fails, it's done. */
async function begin(repo: string, run: ReviewRun, reviewer: RepoReviewer): Promise<void> {
  let worktree: Worktree | null = null;
  try {
    const short = run.commit.sha.slice(0, 7);
    worktree = await createWorktree(repo, branchName(`review ${short}`), reviewRuns.worktreesFolder(), { from: run.task, base: run.commit.sha, mode: await store.worktreeMode() });
    const files = await commitFiles(worktree.path, run.commit.sha);
    const changed = files ? `The files it changed:\n\n${files}\n\ncommit_diff shows its changes.` : "It changed no file.";
    const text = `Review commit ${short} (“${run.commit.subject}”) against your instructions: your worktree is checked out at it. ${changed} End with finish_review.`;
    // Its own model, else the one the task's own chat replies with.
    const model = reviewer.model ?? (await store.threads()).find((t) => t.worktreePath === run.task && !t.role && !t.reviewRun)?.model;
    const now = Date.now();
    const chat: Thread = { id: run.chat, projectId: run.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: `${run.reviewer} · ${short}`, createdAt: now, updatedAt: now, mode: "legacy", reviewRun: run.id, ...(model !== undefined && { model }), messages: [userMessage(text, [], now, [])] };
    await store.saveThread(chat);
    await reply(chat.id);
  } catch (err) {
    console.error(`couldn't review ${run.commit.sha}:`, err);
    if (claim(run)) await finish(run, worktree);
  }
}

const worktreeOf = (chat: Thread | null): Worktree | null => (chat?.worktreePath ? { path: chat.worktreePath, label: chat.worktreeLabel, branch: chat.worktreeLabel || null, isMain: false } : null);

/**
 * Done (its reply ended, it never started, or it's stopped), by what claimed it: its worktree gone, then its verdict, the one
 * its chat gave if it gave one, else `stopped` (canceled), else none. Till then it's going, so one the app quits meanwhile
 * is settled, its worktree with it, as it opens again.
 */
async function finish(run: ReviewRun, worktree: Worktree | null, stopped?: Review): Promise<Review> {
  placeOf.delete(run.id);
  const repo = (await store.projects()).find((p) => p.id === run.projectId)?.path;
  if (repo && worktree) await deleteWorktree(repo, worktree).catch((err: unknown) => console.error("couldn't remove a review's worktree:", err));
  const given = (await store.thread(run.chat))?.review;
  const verdict: Review = given && given.state !== "running" ? given : (stopped ?? { state: "none" });
  await reviewRuns.judge(run.id, () => verdict);
  emit("state:changed");
  for (const listener of verdictListeners) listener(run.task);
  return verdict;
}

/** A review going, stopped once it's begun, unless it's ended meanwhile: its reply, then the rest of it (finish). */
async function stop(run: ReviewRun, verdict?: Review): Promise<void> {
  await beginning.get(run.id);
  if (!claim(run)) return;
  stopChat(run.chat);
  await finish(run, worktreeOf(await store.thread(run.chat)), verdict);
}

/** A review chat's reply ended: its review's done (unless it was stopped). Given, the next one's turn now; else at the next look. */
export async function prReviewEnded(threadId: string): Promise<void> {
  const chat = await store.thread(threadId);
  const run = chat?.reviewRun ? (await reviewRuns.list()).find((r) => r.id === chat.reviewRun) : undefined;
  if (!chat || run?.review.state !== "running" || !claim(run)) return;
  if ((await finish(run, worktreeOf(chat))).state !== "none") void look();
}

/** As the app starts: the reviews it was at as it last quit, done. */
async function settleLeft(): Promise<void> {
  for (const run of (await reviewRuns.list()).filter((r) => r.review.state === "running")) {
    if (claim(run)) await finish(run, worktreeOf(await store.thread(run.chat)));
  }
}

/** A task's project's reviewers that review here, and the commit its branch is at, asked of them (Review asks the same). */
async function botsOf(task: string): Promise<{ bots: RepoReviewer[]; head: string }> {
  const chat = (await store.threads()).find((t) => t.worktreePath === task && !t.role && !t.reviewRun && !t.archivedAt);
  const project = chat?.projectId ? (await store.projects()).find((p) => p.id === chat.projectId && !p.removedAt) : undefined;
  const bots = project?.path ? await repoReviewers.localOf(project.id) : [];
  const head = bots.length > 0 ? (await git(task, "rev-parse", "HEAD").catch(() => "")).trim() : "";
  if (project && head) await askTask(project, task);
  return { bots: head ? bots : [], head };
}

/**
 * A task's reviewers, all those that review here (run_reviewers): its own reviewer agents (reviewers.ts), given its changes
 * since its base branch, and its project's, asked of its newest commit; each one's verdict once it's given, or as it is at the
 * time limit (or once its branch has gone on past the commit asked).
 */
export async function reviewTask(task: string, names: string[] | undefined, signal: AbortSignal, timeoutMs: number): Promise<{ name: string; verdict: Review }[]> {
  const { bots, head } = names?.length ? { bots: [], head: "" } : await botsOf(task);
  const own = await runReviewers(task, names, signal, timeoutMs).catch((err: unknown) => {
    if (bots.length > 0 && err instanceof Error && err.message.startsWith("No reviewer")) return [];
    throw err;
  });
  const end = Date.now() + timeoutMs;
  for (;;) {
    const runs = await reviewRuns.list();
    const theirs = bots.map((b) => ({ name: b.name, verdict: runs.find((run) => run.reviewerId === b.id && run.commit.sha === head)?.review ?? { state: "none" as const } }));
    const moved = head !== "" && (await git(task, "rev-parse", "HEAD").catch(() => "")).trim() !== head;
    if (theirs.every((v) => v.verdict.state !== "running" && v.verdict.state !== "none") || moved || Date.now() > end || signal.aborted) return [...own, ...theirs];
    await delay(1000);
  }
}

/** A task deleted: its reviews go with it, those going stopped and their worktrees removed first (the next ones' turn). */
export async function forgetTask(task: string): Promise<void> {
  for (const [sha, asked] of wanted) if (asked.task === task) wanted.delete(sha);
  const going = (await reviewRuns.list()).filter((r) => r.task === task && r.review.state === "running");
  await Promise.all(going.map((run) => stop(run)));
  await reviewRuns.forget(task);
  if (going.length > 0) void look();
}
