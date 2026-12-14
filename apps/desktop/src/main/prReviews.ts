import { randomUUID } from "node:crypto";
import { isSideChat, type RepoReviewer, type Review, type ReviewRun, type Thread, type Worktree } from "../shared/types";
import { reply } from "./ai";
import { store } from "./data";
import { createWorktree, deleteWorktree, git } from "./git";
import { emit } from "./ipc";
import { branchName, userMessage } from "./messages";
import * as repoReviewers from "./repoReviewers";
import { diffBlock } from "./reviewers";
import * as reviewRuns from "./reviewRuns";
import { shownWorktrees, stopChat } from "./state";
import { defaultBranchOf, reviewDiff } from "./status";
import type { StoredProject } from "./store";

/**
 * PR reviews here (docs/design.md, PR reviewers): every commit in a task (not an archived one) is reviewed by each of its
 * project's reviewers that run here, once (reviewRuns.reviewed), a pull request or not, whenever the reviewer was made. A
 * task's commits are its chats': those on each one's worktree's branch, merges aside, that the branch it came from hasn't
 * (an agent's branch, its task's; else the default one), nor the default one (here or on origin). Every few seconds, and as
 * each review ends, those not reviewed yet are looked for: one queue for the app, newest commits first, two at a time. A
 * review: in a worktree of its own off the commit, a review chat there, the app's own reply (no window need show it), its
 * verdict its run's (reviewRuns.ts); its worktree goes once it's done.
 */
const EVERY = 5000;
/** At most this many review at once, across the app; the rest wait their turn, the newest commits' first. */
const AT_ONCE = 2;

type Commit = ReviewRun["commit"] & { at: number };
/** A chat's worktree, its branch, the task it's in (its own, or its branch's task), and the refs whose commits aren't its (the one it came from first). */
type Place = { worktree: string; branch: string; task: string; bases: string[] };
type Due = { projectId: string; repo: string; task: string; reviewer: RepoReviewer; commit: Commit };

/** Looks asked for, and whether one's going. */
let asked = 0;
let looking = false;
/** Each chat's worktree's commits as last listed, what they were listed from (its branch's commit, its bases'), and the look that last asked. */
const listed = new Map<string, { from: string; commits: Commit[]; tick: number }>();
let tick = 0;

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
  }
  looking = false;
}

const keyOf = (due: Due) => reviewRuns.keyOf(due.reviewer.id, due.commit.sha);

/** The commits due a review, newest first, as many as there's room for, started (each once: its run's made first). */
async function lookOnce(): Promise<void> {
  const runs = await reviewRuns.list();
  let room = AT_ONCE - runs.filter((r) => r.review.state === "running").length;
  if (room <= 0) return;
  tick++;
  const reviewed = await reviewRuns.reviewed(runs);
  // One project that can't be looked at holds up no other's.
  const lookIn = (project: StoredProject) =>
    dueIn(project).catch((err: unknown) => {
      console.error(`couldn't look for ${project.name}'s commits to review:`, err);
      return [];
    });
  // The sort's stable: a commit's reviewers in their order.
  const due = (await Promise.all((await store.projects()).map(lookIn))).flat().filter((d) => !reviewed.has(keyOf(d))).sort((a, b) => b.commit.at - a.commit.at);
  for (const d of due) {
    if (room <= 0) break;
    // A commit can be two chats' (an agent's branch's, and its task's once it's merged there): reviewed as the first's.
    if (reviewed.has(keyOf(d))) continue;
    reviewed.add(keyOf(d));
    room--;
    await start(d);
  }
  // Those of worktrees gone (or no chat's now) forgotten.
  for (const [worktree, kept] of listed) if (kept.tick !== tick) listed.delete(worktree);
}

/** A project's chats' commits, each with each of its reviewers that run here. */
async function dueIn(project: StoredProject): Promise<Due[]> {
  const repo = project.removedAt ? null : project.path;
  const reviewers = repo ? await repoReviewers.localOf(project.id) : [];
  const places = repo && reviewers.length > 0 ? await placesOf(project, repo) : [];
  if (!repo || places.length === 0) return [];
  const refs = await refsOf(repo);
  const due: Due[] = [];
  for (const place of places) {
    const commits = await commitsOf(repo, place, refs);
    due.push(...commits.flatMap((commit) => reviewers.map((reviewer) => ({ projectId: project.id, repo, task: place.task, reviewer, commit }))));
  }
  return due;
}

/**
 * A project's chats' worktrees on a branch (a side chat's is its chat's, a review chat's none), each with its task and the refs
 * whose commits aren't its: the branch it came from (an agent's branch, its task's; else the default one), then the default
 * one, each here and on origin.
 */
async function placesOf(project: StoredProject, repo: string): Promise<Place[]> {
  const defaultBranch = await defaultBranchOf(repo);
  if (!defaultBranch) return [];
  const [worktrees, threads] = await Promise.all([shownWorktrees(project), store.threads()]);
  const withChats = new Set(threads.flatMap((t) => (t.worktreePath && !t.reviewRun && !t.archivedAt && !isSideChat(t) ? [t.worktreePath] : [])));
  return worktrees.flatMap((w) => {
    if (!withChats.has(w.path) || !w.branch) return [];
    const task = worktrees.find((t) => t.path === w.task);
    const bases = [...new Set([task?.branch ?? defaultBranch, defaultBranch])].flatMap((b) => [`refs/heads/${b}`, `refs/remotes/origin/${b}`]);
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

/** Its run made at once (so it's never started twice), then the rest of it as it can be. */
async function start({ projectId, repo, task, reviewer, commit }: Due): Promise<void> {
  const run: ReviewRun = { id: randomUUID(), reviewerId: reviewer.id, reviewer: reviewer.name, projectId, task, commit: { sha: commit.sha, subject: commit.subject }, review: { state: "running" }, at: Date.now(), chat: randomUUID() };
  await reviewRuns.add(run);
  // Not stateChanged: a review opens or merges no pull request, so the ones known stay so.
  emit("state:changed");
  void begin(repo, run);
}

/** Its worktree off the commit, its chat there with the commit's changes, and its reply; if any of it fails, it's done. */
async function begin(repo: string, run: ReviewRun): Promise<void> {
  let worktree: Worktree | null = null;
  try {
    const short = run.commit.sha.slice(0, 7);
    worktree = await createWorktree(repo, branchName(`review ${short}`), reviewRuns.worktreesFolder(), { from: run.task, base: run.commit.sha, mode: await store.worktreeMode() });
    const changes = await reviewDiff(worktree.path, run.commit.sha, null);
    const text = `Review commit ${short} (“${run.commit.subject}”) against your instructions. Its changes:\n\n${diffBlock(changes)}\n\nEnd with finish_review.`;
    // The model the task's own chat replies with.
    const model = (await store.threads()).find((t) => t.worktreePath === run.task && !t.role && !t.reviewRun)?.model;
    const now = Date.now();
    const chat: Thread = { id: run.chat, projectId: run.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: `${run.reviewer} · ${short}`, createdAt: now, updatedAt: now, mode: "legacy", reviewRun: run.id, ...(model !== undefined && { model }), messages: [userMessage(text, [], now, [])] };
    await store.saveThread(chat);
    await reply(chat.id);
  } catch (err) {
    console.error(`couldn't review ${run.commit.sha}:`, err);
    await finish(run, worktree);
  }
}

const worktreeOf = (chat: Thread): Worktree | null => (chat.worktreePath ? { path: chat.worktreePath, label: chat.worktreeLabel, branch: chat.worktreeLabel || null, isMain: false } : null);

/**
 * Done (its reply ended, or it never started): its worktree gone, then its verdict the one its chat gave, if it gave one. Till
 * then it's going, so one the app quits meanwhile is settled, its worktree with it, as it opens again.
 */
async function finish(run: ReviewRun, worktree: Worktree | null): Promise<Review> {
  const repo = (await store.projects()).find((p) => p.id === run.projectId)?.path;
  if (repo && worktree) await deleteWorktree(repo, worktree).catch((err: unknown) => console.error("couldn't remove a review's worktree:", err));
  const given = (await store.thread(run.chat))?.review;
  const verdict: Review = given && given.state !== "running" ? given : { state: "none" };
  await reviewRuns.judge(run.id, () => verdict);
  emit("state:changed");
  return verdict;
}

/**
 * A reply ended: a review chat's, its review's done. Given, the next one's turn now; else at the next look, so reviews that
 * can't be given (a model that fails, say) aren't rushed through one after another.
 */
export async function prReviewEnded(threadId: string): Promise<void> {
  const chat = await store.thread(threadId);
  const run = chat?.reviewRun ? (await reviewRuns.list()).find((r) => r.id === chat.reviewRun) : undefined;
  if (!chat || run?.review.state !== "running") return;
  if ((await finish(run, worktreeOf(chat))).state !== "none") void look();
}

/** As the app starts: the reviews it was at as it last quit, done. */
async function settleLeft(): Promise<void> {
  for (const run of (await reviewRuns.list()).filter((r) => r.review.state === "running")) {
    const chat = await store.thread(run.chat);
    await finish(run, chat && worktreeOf(chat));
  }
}

/** A task deleted: its reviews go with it, one going stopped and its worktree removed first (the next ones' turn). */
export async function forgetTask(task: string): Promise<void> {
  const going = (await reviewRuns.list()).filter((r) => r.task === task && r.review.state === "running");
  for (const run of going) {
    stopChat(run.chat);
    const chat = await store.thread(run.chat);
    await finish(run, chat && worktreeOf(chat));
  }
  await reviewRuns.forget(task);
  if (going.length > 0) void look();
}
