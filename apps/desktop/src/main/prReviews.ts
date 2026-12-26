import { randomUUID } from "node:crypto";
import { copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { inheritedSettings } from "../shared/chatSettings";
import { isSessionRoot, lookup, sessionAt } from "../shared/sessions";
import type { RepoReviewer, Review, ReviewRun, Thread, Worktree } from "../shared/types";
import { killTree } from "./agent/agents";
import { aiSettings, interrupt, reply } from "./ai";
import { backgroundChatsOf } from "./backgroundChats";
import { forgetBackgroundWorktrees } from "./backgroundWorktrees";
import { closeTab, listTabs } from "./browser";
import { exec } from "./children";
import { dataFile, store } from "./data";
import { createWorktree, deleteWorktree, git } from "./git";
import { stillOpen, thisApp, type AppProcess } from "./instances";
import { emit, type Handlers } from "./ipc";
import { appMessage, branchName } from "./messages";
import { repliesHeld } from "./replies";
import * as repoReviewers from "./repoReviewers";
import * as reviewRuns from "./reviewRuns";
import { shownWorktrees } from "./state";
import { branchRefs, repoDefaultBranch } from "./branches";
import { commitFiles } from "./status";
import type { StoredProject } from "./store";
import { stopTasksOf } from "./tasks";
import { closeTerminal } from "./terminal";

const checks = process.argv.includes("--mock-ai");

/**
 * PR reviews here (docs/design.md, PR reviewers): a task's commits asked to be reviewed (its swarm's run_reviewers:
 * reviewAsks.ts) are each reviewed by each of its project's reviewers that run here that was asked, once (reviewRuns.reviewed): newest
 * first, two at a time across the app. A task's commits are its chats' branches' own (those each one's branch has and the
 * branch it came from hasn't, including a merge at the tip); with Interrupt PR reviewers at Cancel (Settings › Toggles; so at first), only
 * each branch's newest is asked, a review whose branch has moved on is stopped, canceled, and one asked whose branch moved
 * on before it began is canceled, never started. A review: in a worktree of its own at the commit, a review chat there,
 * told the commit and the files it changed, the app's own reply; its verdict its run's (reviewRuns.ts); its worktree goes
 * once it's done.
 */
const EVERY = (checks && Number(process.env.VOID_REVIEW_EVERY_MS)) || 5000;
const AT_ONCE = 2;

type Commit = ReviewRun["commit"] & { at: number };
/**
 * A commit asked to be reviewed, on `branch`, the branch of a task's chat's `worktree` (`bases`: the refs whose commits aren't
 * its), by the project's reviewers `only` names (by id), or by all of them; `work`, one of its lines not committed (workCommit),
 * on no branch, never stale.
 */
type Asked = { projectId: string; repo: string; task: string; worktree: string; branch: string; bases: string[]; commit: Commit; only: string[]; work?: true };

/** Those of a project's reviewers a commit's asked of. */
const askedOf = (asked: Asked, reviewers: RepoReviewer[]): RepoReviewer[] => reviewers.filter((r) => asked.only.includes(r.id));

/** Requests include the project, since two projects can contain the same commit. */
const requestKey = (projectId: string, sha: string) => `${projectId} ${sha}`;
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
  ...reviewRuns.reviewRunHandlers,
  getCancelStaleReviews: cancelsStale,
  setCancelStaleReviews: async (on) => (await settings.change((saved) => ({ ...saved, cancelStale: on }))).cancelStale !== false,
} satisfies Partial<Handlers>;

/** What's told of each review done (its task's worktree): a run_reviewers ask of it may be over (reviewAsks.ts). */
const verdictListeners: ((task: string) => void)[] = [];
export const onVerdict = (listener: (task: string) => void): void => void verdictListeners.push(listener);

/**
 * A project's chats' worktrees on a branch (not a review's, nor a side chat's or a background agent's), each with its task
 * (the worktree of the session's own chat that works there: shared/sessions.ts sessionAt) and the refs whose commits aren't
 * its (the branch it was made off's, and the default one).
 */
async function placesOf(project: StoredProject, repo: string): Promise<{ worktree: string; branch: string; task: string; bases: string[] }[]> {
  const defaultBranch = await repoDefaultBranch(repo);
  if (!defaultBranch) return [];
  const [worktrees, threads] = await Promise.all([shownWorktrees(project), store.threads()]);
  const byId = lookup(threads);
  return worktrees.flatMap((w) => {
    const session = sessionAt(threads, w.path);
    if (session === null || !w.branch) return [];
    const from = worktrees.find((t) => t.path === w.from);
    const bases = [...new Set([from?.branch ?? defaultBranch, defaultBranch])].flatMap((b) => [`refs/heads/${b}`, `refs/remotes/origin/${b}`]);
    return [{ worktree: w.path, branch: w.branch, task: byId(session)?.worktreePath ?? w.path, bases }];
  });
}

/** The branch's own commits, newest first. Review a merge at its tip too, including any conflict resolution. */
async function ownCommits(repo: string, head: string, [first, ...others]: string[]): Promise<Commit[]> {
  if (!first || !(await git(repo, "merge-base", head, first).then(() => true, () => false))) return [];
  const out = await git(repo, "log", "--format=%H%x1f%P%x1f%ct%x1f%s%x1e", head, "--not", first, ...others, "--");
  return out.split("\x1e").flatMap((record, i) => {
    const [sha = "", parents = "", at = "", subject = ""] = record.trim().split("\x1f");
    return sha && (i === 0 || !parents.includes(" ")) ? [{ sha, subject, at: Number(at) * 1000 }] : [];
  });
}

/** An explicit request only schedules the selected bots. Adding another bot later doesn't implicitly start it. */
function enqueue(asked: Asked): void {
  const key = requestKey(asked.projectId, asked.commit.sha);
  const previous = wanted.get(key);
  const only = previous ? [...new Set([...previous.only, ...asked.only])] : asked.only;
  wanted.set(key, { ...asked, only });
}

/** Return the exact commits queued for this request, even if the branch moves before the reviews begin. */
export async function askBots(projectId: string, task: string, only: string[]): Promise<string[]> {
  const project = (await store.projects()).find((p) => p.id === projectId && !p.removedAt);
  const repo = project?.path;
  if (!project || !repo) throw new Error("This session has no project repository.");
  const work = await workCommit(task);
  if (work) {
    const commit = { sha: work, subject: "Work not committed yet", at: Date.now() };
    enqueue({ projectId, repo, task, worktree: task, branch: "", bases: [], commit, work: true, only });
    void look();
    return [work];
  }
  const [newestOnly, refs, places] = await Promise.all([cancelsStale(), branchRefs(repo), placesOf(project, repo)]);
  const commits = new Set<string>();
  const branches = places.filter((p) => p.task === task).sort((a, b) => Number(b.worktree === task) - Number(a.worktree === task));
  for (const place of branches) {
    const bases = place.bases.filter((ref) => refs.has(ref));
    const own = await ownCommits(repo, `refs/heads/${place.branch}`, bases);
    for (const commit of newestOnly ? own.slice(0, 1) : own) {
      commits.add(commit.sha);
      enqueue({ ...place, projectId, repo, bases, commit, only });
    }
  }
  if (!commits.size) throw new Error("Nothing to review yet: this session has no changes since its base branch.");
  void look();
  return [...commits];
}

/** Git, with an index of its own (the worktree's own untouched), as a commit of the work's made. */
const withIndex = (cwd: string, index: string, ...args: string[]) =>
  exec("git", args, { cwd, env: { ...process.env, GIT_INDEX_FILE: index, GIT_AUTHOR_NAME: "Void", GIT_AUTHOR_EMAIL: "void@localhost", GIT_COMMITTER_NAME: "Void", GIT_COMMITTER_EMAIL: "void@localhost" } }).then((done) => done.stdout.trim());

/**
 * A commit of a worktree's lines not committed, on its branch's newest (null with none): what's ignored left out, made with
 * an index of its own (a copy of the worktree's, so only what changed is read), kept at refs/void/work/<its branch> till the
 * next one (the same work, the same commit: reviewed once).
 */
async function workCommit(worktree: string): Promise<string | null> {
  const dirty = (await git(worktree, "status", "--porcelain")).trim() !== "";
  if (!dirty) return null;
  const index = path.join(tmpdir(), `void-work-${randomUUID()}`);
  try {
    const own = (await git(worktree, "rev-parse", "--git-path", "index")).trim();
    await copyFile(path.resolve(worktree, own), index).catch(() => withIndex(worktree, index, "read-tree", "HEAD"));
    await withIndex(worktree, index, "add", "-A");
    const [tree, head, branch] = await Promise.all([withIndex(worktree, index, "write-tree"), git(worktree, "rev-parse", "HEAD").then((out) => out.trim()), git(worktree, "symbolic-ref", "--short", "HEAD").then((out) => out.trim(), () => "detached")]);
    const ref = `refs/void/work/${branch}`;
    const kept = await git(worktree, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`).then((out) => out.trim(), () => "");
    const same = kept && (await git(worktree, "log", "-1", "--format=%T %P", kept).then((out) => out.trim(), () => "")) === `${tree} ${head}`;
    if (same) return kept;
    const sha = await withIndex(worktree, index, "commit-tree", tree, "-p", head, "-m", "Work not committed yet");
    await git(worktree, "update-ref", ref, sha);
    return sha;
  } finally {
    await rm(index, { force: true });
  }
}

/** While a queued run waits for a slot, it has no record in review-runs.json yet. */
export const pendingReview = (projectId: string, sha: string, reviewer: string): boolean =>
  wanted.get(requestKey(projectId, sha))?.only.includes(reviewer) ?? false;

/** Signed out (stopSessions.ts): the reviews asked and not begun aren't, as a quit leaves them; those going end with their replies. */
export const dropQueuedReviews = (): void => wanted.clear();

/** From now on; what was being reviewed as an app last quit, settled first. */
export function startPrReviews(): void {
  void settleLeft(true)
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

/** A branch's newest own commit, as the reviews take it. */
const newestOf = async (a: Asked): Promise<string | undefined> => (await ownCommits(a.repo, `refs/heads/${a.branch}`, a.bases))[0]?.sha;

/** A review going stale (Cancel stale on): its branch's newest own commit is another one now. */
const isStale = async (run: ReviewRun): Promise<boolean> => {
  const place = placeOf.get(run.id);
  if (!place || place.work) return false;
  const newest = await newestOf(place);
  return newest !== undefined && newest !== run.commit.sha;
};

/**
 * The commits asked, on a branch a chat's still on: those due now, newest first (Cancel stale on, each its branch's newest
 * own commit), and those whose branch has gone on past them (`passed`).
 */
async function dueNow(newestOnly: boolean): Promise<{ due: Asked[]; passed: Asked[] }> {
  if (!wanted.size) return { due: [], passed: [] };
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
  const tops = await Promise.all(shown.map(async (a) => (newestOnly && !a.work ? newestOnce(a) : a.commit.sha)));
  const due = shown.filter((a, i) => tops[i] === a.commit.sha).sort((a, b) => b.commit.at - a.commit.at);
  return { due, passed: shown.filter((a, i) => tops[i] !== undefined && tops[i] !== a.commit.sha) };
}

/**
 * Those left going by an app that's gone settled, stale reviews stopped, and those of the commits passed over before they
 * began canceled; then each due commit's reviewers that haven't, newest first, as many as there's room for (each run made
 * first).
 */
async function lookOnce(): Promise<void> {
  await settleLeft(false);
  const newestOnly = await cancelsStale();
  const going = async () => (await reviewRuns.list()).filter((r) => r.review.state === "running");
  if (newestOnly) for (const run of await going()) if (await isStale(run)) await stop(run, { state: "canceled" });
  const taken = await reviewRuns.reviewed(await reviewRuns.list());
  const { due, passed } = await dueNow(newestOnly);
  for (const asked of passed) await cancelUnbegun(asked, taken);
  let room = AT_ONCE - (await going()).length;
  for (const asked of due) {
    for (const reviewer of askedOf(asked, await repoReviewers.localOf(asked.projectId))) {
      const key = reviewRuns.keyOf(reviewer.id, asked.commit.sha);
      if (room <= 0 || taken.has(key) || repliesHeld()) continue;
      taken.add(key);
      room--;
      await start(asked, reviewer);
    }
  }
}

/**
 * A commit asked whose branch went on past it before its reviewers began: each one's run canceled, never started (no chat),
 * and its task told, as of a review done: a run_reviewers ask would otherwise wait on it (reviewAsks.ts).
 */
async function cancelUnbegun(asked: Asked, taken: Set<string>): Promise<void> {
  const left = askedOf(asked, await repoReviewers.localOf(asked.projectId)).filter((r) => !taken.has(reviewRuns.keyOf(r.id, asked.commit.sha)));
  if (left.length === 0) return;
  await reviewRuns.add(...left.map((reviewer) => runOf(asked, reviewer, { state: "canceled" })));
  emit("state:changed");
  for (const listener of verdictListeners) listener(asked.task);
}

/** A reviewer's run of an asked commit, as it starts (going), or as it's canceled before it began. */
const runOf = ({ projectId, task, commit }: Asked, reviewer: RepoReviewer, review: Review): ReviewRun => ({ id: randomUUID(), reviewerId: reviewer.id, reviewer: reviewer.name, projectId, task, commit: { sha: commit.sha, subject: commit.subject }, instructions: reviewer.instructions, review, at: Date.now(), chat: randomUUID() });

/** Its run made at once (so it's never started twice), saying it's this app's, then the rest of it as it can be. */
async function start(asked: Asked, reviewer: RepoReviewer): Promise<void> {
  const { repo, commit } = asked;
  const run: ReviewRun = { ...runOf(asked, reviewer, { state: "running" }), app: thisApp };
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
    // Its bot's model (with its effort and fast mode); one made before bots had their own, your default chat model, as its
    // page's picker shows (the user's call, Dec 18); otherwise its task's settings (its asks show there).
    const model = reviewer.model ?? (await aiSettings()).model ?? undefined;
    const manager = (await store.threads()).find((t) => t.worktreePath === run.task && isSessionRoot(t) && !t.archivedAt);
    if (!manager) throw new Error("The session's chat is no longer available.");
    const now = Date.now();
    const chat: Thread = { id: run.chat, projectId: run.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: `${run.reviewer} · ${short}`, createdAt: now, updatedAt: now, reviewRun: run.id, reviewFor: manager.id, ...inheritedSettings(manager, model), ...(reviewer.model && reviewer.effort && { effort: reviewer.effort }), ...(reviewer.model && reviewer.fast && { fast: true }), messages: [appMessage(text, [], now)] };
    await store.saveThread(chat);
    if (repliesHeld()) throw new Error("Signed out as it began.");
    await reply(chat.id);
  } catch (err) {
    console.error(`couldn't review ${run.commit.sha}:`, err);
    if (claim(run)) await finish(run, worktree);
  }
}

const worktreeOf = (chat: Thread | null): Worktree | null => (chat?.worktreePath ? { path: chat.worktreePath, label: chat.worktreeLabel, branch: chat.worktreeLabel || null, isMain: false } : null);

/** A review owns its tools and any helpers it started, even on cancellation. */
async function closeReviewTools(chat: string, repo: string | undefined): Promise<void> {
  stopTasksOf(chat);
  for (const { tab } of listTabs(chat)) closeTab(tab);
  for (const id of backgroundChatsOf(chat)) {
    const child = await store.thread(id);
    if (!child) continue;
    await killTree(store, child);
    for (const { tab } of listTabs(id)) closeTab(tab);
    if (child.worktreePath) closeTerminal(child.worktreePath);
    await forgetBackgroundWorktrees(child, repo);
  }
}

/**
 * Done (its reply ended, it never started, or it's stopped), by what claimed it: its worktree gone, then its verdict, the one
 * its chat gave if it gave one, else `stopped` (canceled), else none. Till then it's going, so one the app quits meanwhile
 * is settled, its worktree with it, as it opens again.
 */
async function finish(run: ReviewRun, worktree: Worktree | null, stopped?: Review): Promise<Review> {
  placeOf.delete(run.id);
  const repo = (await store.projects()).find((p) => p.id === run.projectId)?.path;
  await closeReviewTools(run.chat, repo).catch((err: unknown) => console.error("couldn't close a review's tools:", err));
  if (worktree) closeTerminal(worktree.path);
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
  await interrupt(run.chat);
  await finish(run, worktreeOf(await store.thread(run.chat)), verdict);
}

/** A review chat's reply ended: its review's done (unless it was stopped). Given, the next one's turn now; else at the next look. */
export async function prReviewEnded(threadId: string): Promise<void> {
  const chat = await store.thread(threadId);
  const run = chat?.reviewRun ? (await reviewRuns.list()).find((r) => r.id === chat.reviewRun) : undefined;
  if (!chat || run?.review.state !== "running" || !claim(run)) return;
  if ((await finish(run, worktreeOf(chat))).state !== "none") void look();
}

/**
 * The reviews an app left going as it went (quit, or crashed), done: as the app starts, and as it looks. Another app with this
 * data folder open (an installed copy and a development build can share it) goes on with its own, so neither ends the
 * other's (the user's call, Dec 20); once one's gone, the other ends what it left. A run from before runs said whose app's,
 * as the app starts only.
 */
async function settleLeft(starting: boolean): Promise<void> {
  // Each app asked about once a look.
  const open = new Map<string, Promise<boolean>>();
  const isOpen = (app: AppProcess) => {
    const key = `${app.pid} ${app.since}`;
    const asked = open.get(key) ?? stillOpen(app);
    open.set(key, asked);
    return asked;
  };
  for (const run of (await reviewRuns.list()).filter((r) => r.review.state === "running")) {
    if (run.app ? await isOpen(run.app) : !starting) continue;
    if (claim(run)) await finish(run, worktreeOf(await store.thread(run.chat)));
  }
}

/** A task deleted: its reviews go with it, those going stopped and their worktrees removed first (the next ones' turn). */
export async function forgetTask(task: string): Promise<void> {
  for (const [key, asked] of wanted) if (asked.task === task) wanted.delete(key);
  const going = (await reviewRuns.list()).filter((r) => r.task === task && r.review.state === "running");
  await Promise.all(going.map((run) => stop(run)));
  await reviewRuns.forget(task);
  if (going.length > 0) void look();
}
