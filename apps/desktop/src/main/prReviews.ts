import { randomUUID } from "node:crypto";
import { isHiddenChat, isSideChat, type RepoReviewer, type Review, type ReviewRun, type Thread, type Worktree } from "../shared/types";
import { reply } from "./ai";
import { dataFile, store } from "./data";
import { createWorktree, deleteWorktree, git } from "./git";
import { emit, type Handlers } from "./ipc";
import { branchName, userMessage } from "./messages";
import * as repoReviewers from "./repoReviewers";
import * as reviewRuns from "./reviewRuns";
import { say, shownWorktrees, stopChat } from "./state";
import { commitFiles, defaultBranchOf } from "./status";
import type { StoredProject } from "./store";

const checks = process.argv.includes("--mock-ai");

/**
 * PR reviews here (docs/design.md, PR reviewers): every commit in a task (not an archived one) is reviewed by each of its
 * project's reviewers that run here, once (reviewRuns.reviewed), a pull request or not, whenever the reviewer was made. A
 * task's commits are its chats': those on each one's worktree's branch, merges aside, that the branch it came from hasn't
 * (an agent's branch, its task's; else the default one), nor the default one (here or on origin). Every few seconds, and as
 * each review ends, those not reviewed yet are looked for: one queue for the app, newest commits first, two at a time. A
 * review: in a worktree of its own checked out at the commit, a review chat there, told the commit and the files it
 * changed (it reads the changes itself: commit_diff), the app's own reply (no window need show it), its verdict its run's
 * (reviewRuns.ts); its worktree goes once it's done. With Stale PR reviewers at Cancel (Settings › Toggles; so at first),
 * only a branch's newest commit is reviewed: those under it are canceled, never started, and one going whose branch has a
 * newer commit since is stopped, canceled. Once a commit's reviews are all in, what they failed goes to its task's Swarm
 * Manager, to fix (tell).
 */
const EVERY = (checks && Number(process.env.VOID_REVIEW_EVERY_MS)) || 5000;
/** At most this many review at once, across the app; the rest wait their turn, the newest commits' first. */
const AT_ONCE = 2;
/** How often a task's Swarm Manager is told what its PR reviewers failed, from the user's last message in the task. */
const ROUNDS = 3;

type Commit = ReviewRun["commit"] & { at: number };
/** A chat's worktree, its branch, the task it's in (its own, or its branch's task), and the refs whose commits aren't its (the one it came from first). */
type Place = { worktree: string; branch: string; task: string; bases: string[] };
/** A commit due a review by `reviewer`, on the branch of the chat's `worktree`. */
type Due = { projectId: string; repo: string; task: string; worktree: string; reviewer: RepoReviewer; commit: Commit };

/** Looks asked for, and whether one's going. */
let asked = 0;
let looking = false;
// For the checks (--mock-ai): how often it looks (VOID_REVIEW_EVERY_MS), and the looks done so far, so one can wait for a
// whole look after what it changed (nothing else says a look that found nothing due is done).
declare global {
  var reviewLooks: number | undefined;
}
/** Each chat's worktree's commits as last listed, what they were listed from (its branch's commit, its bases'), and the look that last asked. */
const listed = new Map<string, { from: string; commits: Commit[]; tick: number }>();
let tick = 0;
/** Each review going, by its run: the chat's worktree whose branch has its commit (a newer one there makes it stale). */
const placeOf = new Map<string, string>();
/** Reviews being begun, by their runs: one's stopped once it's begun (its worktree made, its reply going), not before. */
const beginning = new Map<string, Promise<void>>();
/** The reviews ended, or ending, since the app opened: each is ended once, by whatever claims it first. */
const claimed = new Set<string>();
/** Tellings, one at a time: two commits' reviews done at once count their rounds in turn. */
let telling = Promise.resolve();

function claim(run: ReviewRun): boolean {
  if (claimed.has(run.id)) return false;
  claimed.add(run.id);
  return true;
}

/** Settings › Toggles' Stale PR reviewers, Cancel or Don’t cancel (pr-reviews.json): Cancel unless it's set otherwise. */
const settings = dataFile<{ cancelStale?: boolean }>("pr-reviews.json", () => ({}));
const cancelsStale = async (): Promise<boolean> => (await settings.read()).cancelStale !== false;

/** Turned on, the reviews gone stale are canceled at the next look; off, every commit's reviewed from then on (those canceled stay so). */
export const prReviewHandlers = {
  getCancelStaleReviews: cancelsStale,
  setCancelStaleReviews: async (on) => (await settings.change((saved) => ({ ...saved, cancelStale: on }))).cancelStale !== false,
} satisfies Partial<Handlers>;

/** From now on; what was being reviewed as the app last quit, settled first. */
export function startPrReviews(): void {
  void settleLeft()
    .catch((err: unknown) => console.error("couldn't settle the reviews left going:", err))
    .finally(() => setInterval(() => void look(), EVERY));
}

/** What's due started, as there's room (lookOnce); asked for again while it looks, it looks again once it's done. */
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

const keyOf = (due: Due) => reviewRuns.keyOf(due.reviewer.id, due.commit.sha);

/**
 * The commits due a review, newest first, as many as there's room for, started (each once: its run's made first). Stale
 * reviews to be canceled (cancelsStale), each branch's newest commit alone is due: first the reviews gone stale are
 * stopped, and those of the commits under it canceled (passOver).
 */
async function lookOnce(): Promise<void> {
  const newestOnly = await cancelsStale();
  tick++;
  const reviewed = await reviewRuns.reviewed(await reviewRuns.list());
  // One project that can't be looked at holds up no other's.
  const lookIn = (project: StoredProject) =>
    dueIn(project, newestOnly).catch((err: unknown): Found => {
      console.error(`couldn't look for ${project.name}'s commits to review:`, err);
      return { due: [], under: [] };
    });
  const found = await Promise.all((await store.projects()).map(lookIn));
  // The sort's stable: a commit's reviewers in their order.
  const due = found.flatMap((f) => f.due).filter((d) => !reviewed.has(keyOf(d))).sort((a, b) => b.commit.at - a.commit.at);
  // Those of worktrees gone (or no chat's now) forgotten.
  for (const [worktree, kept] of listed) if (kept.tick !== tick) listed.delete(worktree);
  const going = () => reviewRuns.list().then((runs) => runs.filter((r) => r.review.state === "running"));
  if (newestOnly) {
    await Promise.all((await going()).filter(isStale).map((run) => stop(run, { state: "canceled" })));
    await passOver(found.flatMap((f) => f.under), due, reviewed);
  }
  let room = AT_ONCE - (await going()).length;
  for (const d of due) {
    if (room <= 0) break;
    // A commit can be two chats' (an agent's branch's, and its task's once it's merged there): reviewed as the first's.
    if (reviewed.has(keyOf(d))) continue;
    reviewed.add(keyOf(d));
    room--;
    await start(d);
  }
}

/**
 * Reviews that won't start, of commits under a newer one on their branch: each a run, canceled, with no chat. Made oldest
 * first, so its task's Background tab lists them under the newer one's; not one due as another branch's newest, nor one reviewed.
 */
async function passOver(under: Due[], due: Due[], reviewed: Set<string>): Promise<void> {
  const newest = new Set(due.map(keyOf));
  const runs: ReviewRun[] = [];
  for (const d of [...under].sort((a, b) => a.commit.at - b.commit.at)) {
    if (reviewed.has(keyOf(d)) || newest.has(keyOf(d))) continue;
    reviewed.add(keyOf(d));
    runs.push(runOf(d, { state: "canceled" }));
  }
  if (runs.length === 0) return;
  await reviewRuns.add(...runs);
  emit("state:changed");
}

/** A project's chats' commits, each with each of its reviewers that run here: those due a review, and those under them. */
type Found = { due: Due[]; under: Due[] };

/** Its chats' commits: every one due, or (`newestOnly`) each branch's newest, the others under it. */
async function dueIn(project: StoredProject, newestOnly: boolean): Promise<Found> {
  const repo = project.removedAt ? null : project.path;
  const reviewers = repo ? await repoReviewers.localOf(project.id) : [];
  const places = repo && reviewers.length > 0 ? await placesOf(project, repo) : [];
  if (!repo || places.length === 0) return { due: [], under: [] };
  const refs = await refsOf(repo);
  const found: Found = { due: [], under: [] };
  for (const place of places) {
    const commits = await commitsOf(repo, place, refs);
    const each = (list: Commit[]) => list.flatMap((commit) => reviewers.map((reviewer) => ({ projectId: project.id, repo, task: place.task, worktree: place.worktree, reviewer, commit })));
    found.due.push(...each(newestOnly ? commits.slice(0, 1) : commits));
    if (newestOnly) found.under.push(...each(commits.slice(1)));
  }
  return found;
}

/**
 * A project's chats' worktrees on a branch (a side chat's is its chat's, a review chat's none), each with its task and the refs
 * whose commits aren't its: the branch it came from (an agent's branch, its task's; else the one it merges into, the default
 * one unless its task says), then the default one, each here and on origin.
 */
async function placesOf(project: StoredProject, repo: string): Promise<Place[]> {
  const defaultBranch = await defaultBranchOf(repo);
  if (!defaultBranch) return [];
  const [worktrees, threads] = await Promise.all([shownWorktrees(project), store.threads()]);
  const withChats = new Set(threads.flatMap((t) => (t.worktreePath && !isHiddenChat(t) && !t.archivedAt && !isSideChat(t) ? [t.worktreePath] : [])));
  return worktrees.flatMap((w) => {
    if (!withChats.has(w.path) || !w.branch) return [];
    const task = worktrees.find((t) => t.path === w.task);
    const bases = [...new Set([task?.branch ?? w.mergeInto ?? defaultBranch, defaultBranch])].flatMap((b) => [`refs/heads/${b}`, `refs/remotes/origin/${b}`]);
    return [{ worktree: w.path, branch: w.branch, task: task?.path ?? w.path, bases }];
  });
}

/** The repository's branches and origin's, each's commit, by its full ref: what tells whether a chat's commits need listing again. */
async function refsOf(repo: string): Promise<Map<string, string>> {
  const out = await git(repo, "for-each-ref", "--format=%(objectname) %(refname)", "refs/heads/", "refs/remotes/origin/").catch(() => "");
  return new Map(
    out.split("\n").flatMap((line): [string, string][] => {
      const [sha = "", ref = ""] = line.split(" ");
      return sha && ref ? [[ref, sha]] : [];
    }),
  );
}

/** A chat's commits: as last listed, unless its branch or one of its bases has moved since. */
async function commitsOf(repo: string, { worktree, branch, bases }: Place, refs: Map<string, string>): Promise<Commit[]> {
  const head = `refs/heads/${branch}`;
  if (!refs.has(head)) return [];
  const there = bases.filter((ref) => refs.has(ref));
  const from = [head, ...there].map((ref) => `${ref} ${refs.get(ref) ?? ""}`).join("\n");
  const kept = listed.get(worktree);
  const commits = kept?.from === from ? kept.commits : await ownCommits(repo, head, there);
  listed.set(worktree, { from, commits, tick });
  return commits;
}

/** The commits, not merges, that `head` has and none of `bases` has, newest first; none, with no history in common with the first. */
async function ownCommits(repo: string, head: string, [first, ...others]: string[]): Promise<Commit[]> {
  // An orphan branch's (none in common with the branch it came from) aren't told apart from that branch's.
  const related = first !== undefined && (await git(repo, "merge-base", head, first).then(() => true, () => false));
  const out = related ? await git(repo, "log", "--no-merges", "--format=%H%x1f%s%x1f%ct%x1e", head, "--not", first, ...others, "--").catch(() => "") : "";
  return out.split("\x1e").flatMap((record) => {
    const [sha = "", subject = "", at = ""] = record.trim().split("\x1f");
    return sha ? [{ sha, subject, at: Number(at) * 1000 }] : [];
  });
}

/**
 * A review going stale: its branch (as listed this look) has a newer commit than its own, one on top of it, or one made since
 * it started that it isn't under (its own amended or rebased away; timed in seconds, as git times them). Its branch not
 * listed now (its chat archived, say), it isn't.
 */
function isStale(run: ReviewRun): boolean {
  const worktree = placeOf.get(run.id);
  const commits = worktree === undefined ? undefined : listed.get(worktree)?.commits;
  const newest = commits?.[0];
  if (!commits || !newest || newest.sha === run.commit.sha) return false;
  return commits.some((c) => c.sha === run.commit.sha) || newest.at >= Math.floor(run.at / 1000) * 1000;
}

/** A due commit's run, as it starts (going), or as it's passed over (canceled). */
const runOf = ({ projectId, task, reviewer, commit }: Due, review: Review): ReviewRun => ({ id: randomUUID(), reviewerId: reviewer.id, reviewer: reviewer.name, projectId, task, commit: { sha: commit.sha, subject: commit.subject }, review, at: Date.now(), chat: randomUUID() });

/** Its run made at once (so it's never started twice), then the rest of it as it can be. */
async function start(due: Due): Promise<void> {
  const { repo, worktree, commit } = due;
  const run = runOf(due, { state: "running" });
  await reviewRuns.add(run);
  placeOf.set(run.id, worktree);
  // Not stateChanged: a review opens or merges no pull request, so the ones known stay so.
  emit("state:changed");
  const begun = begin(repo, run)
    .catch((err: unknown) => console.error(`couldn't end the review of ${commit.sha}:`, err))
    .finally(() => beginning.delete(run.id));
  beginning.set(run.id, begun);
}

/** Its worktree checked out at the commit, its chat there told the commit and its files, and its reply; if any of it fails, it's done. */
async function begin(repo: string, run: ReviewRun): Promise<void> {
  let worktree: Worktree | null = null;
  try {
    const short = run.commit.sha.slice(0, 7);
    worktree = await createWorktree(repo, branchName(`review ${short}`), reviewRuns.worktreesFolder(), { from: run.task, base: run.commit.sha, mode: await store.worktreeMode() });
    const files = await commitFiles(worktree.path, run.commit.sha);
    const changed = files ? `The files it changed:\n\n${files}\n\ncommit_diff shows its changes.` : "It changed no file.";
    const text = `Review commit ${short} (“${run.commit.subject}”) against your instructions: your worktree is checked out at it. ${changed} End with finish_review.`;
    // The model the task's own chat replies with.
    const model = (await store.threads()).find((t) => t.worktreePath === run.task && !t.role && !t.reviewRun)?.model;
    const now = Date.now();
    const chat: Thread = { id: run.chat, projectId: run.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: `${run.reviewer} · ${short}`, createdAt: now, updatedAt: now, mode: "legacy", reviewRun: run.id, ...(model !== undefined && { model }), messages: [userMessage(text, [], now, [])] };
    await store.saveThread(chat);
    await reply(chat.id);
  } catch (err) {
    console.error(`couldn't review ${run.commit.sha}:`, err);
    if (claim(run)) await finish(run, worktree);
  }
}

const worktreeOf = (chat: Thread): Worktree | null => (chat.worktreePath ? { path: chat.worktreePath, label: chat.worktreeLabel, branch: chat.worktreeLabel || null, isMain: false } : null);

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
  if (verdict.state !== "canceled") telling = telling.then(() => tell(run)).catch((err: unknown) => console.error("couldn't tell the Swarm Manager what was found:", err));
  return verdict;
}


/** A task's Swarm Manager: its first chat with no role (not one archived). */
const managerOf = async (task: string): Promise<Thread | undefined> =>
  (await store.threads()).filter((t) => t.worktreePath === task && !t.role && !isHiddenChat(t) && !t.archivedAt).sort((a, b) => a.createdAt - b.createdAt)[0];

/**
 * A review done: once every one of its commit's is (each of its project's reviewers', none canceled), what they failed goes
 * to its task's Swarm Manager as a message, to fix, each fail once; ROUNDS times at most since the user last wrote in the
 * task (userWrote).
 */
async function tell(run: ReviewRun): Promise<void> {
  const manager = await managerOf(run.task);
  const round = (manager?.reviewRound ?? 0) + 1;
  if (!manager || round > ROUNDS) return;
  const reviewers = await repoReviewers.localOf(run.projectId);
  const allIn = (runs: ReviewRun[]) => runs.every((r) => r.review.state !== "running" && r.review.state !== "canceled") && reviewers.every((rv) => runs.some((r) => r.reviewerId === rv.id));
  const found = (await reviewRuns.tell(run.commit.sha, allIn)).flatMap(({ reviewer, review }) => (review.state === "failed" ? [`${reviewer}: ${review.summary}${review.critique ? `\n\n${review.critique}` : ""}`] : []));
  if (found.length === 0) return;
  await store.update(manager.id, (t) => void (t.reviewRound = round));
  await say(manager.id, `PR reviewers found problems in commit ${run.commit.sha.slice(0, 7)} (“${run.commit.subject}”) (round ${round})\n\n${found.join("\n\n")}\n\nFix them.`);
}

/** The user wrote in a task's chat (not a side chat): its Swarm Manager's told what its PR reviewers fail ROUNDS more times. */
export async function userWrote(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  if (!thread?.worktreePath || isSideChat(thread)) return;
  const manager = await managerOf((await store.layout()).branches[thread.worktreePath] ?? thread.worktreePath);
  if (!manager?.reviewRound) return;
  await store.update(manager.id, (t) => {
    delete t.reviewRound;
  });
}

/** A review going, stopped once it's begun, unless it's ended meanwhile: its reply, then the rest of it (finish). */
async function stop(run: ReviewRun, verdict?: Review): Promise<void> {
  await beginning.get(run.id);
  if (!claim(run)) return;
  stopChat(run.chat);
  const chat = await store.thread(run.chat);
  await finish(run, chat && worktreeOf(chat), verdict);
}

/**
 * A reply ended: a review chat's, its review's done (unless it was stopped: that ends it). Given, the next one's turn now;
 * else at the next look, so reviews that can't be given (a model that fails, say) aren't rushed through one after another.
 */
export async function prReviewEnded(threadId: string): Promise<void> {
  const chat = await store.thread(threadId);
  const run = chat?.reviewRun ? (await reviewRuns.list()).find((r) => r.id === chat.reviewRun) : undefined;
  if (!chat || run?.review.state !== "running" || !claim(run)) return;
  if ((await finish(run, worktreeOf(chat))).state !== "none") void look();
}

/** As the app starts: the reviews it was at as it last quit, done. */
async function settleLeft(): Promise<void> {
  for (const run of (await reviewRuns.list()).filter((r) => r.review.state === "running")) {
    if (!claim(run)) continue;
    const chat = await store.thread(run.chat);
    await finish(run, chat && worktreeOf(chat));
  }
}

/** A task deleted: its reviews go with it, those going stopped and their worktrees removed first (the next ones' turn). */
export async function forgetTask(task: string): Promise<void> {
  const going = (await reviewRuns.list()).filter((r) => r.task === task && r.review.state === "running");
  await Promise.all(going.map((run) => stop(run)));
  await reviewRuns.forget(task);
  if (going.length > 0) void look();
}
