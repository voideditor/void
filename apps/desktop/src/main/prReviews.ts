import { randomUUID } from "node:crypto";
import type { RepoReviewer, ReviewRun, Thread, Worktree } from "../shared/types";
import { reply } from "./ai";
import { repoOf } from "./cloudSync";
import { store } from "./data";
import { createWorktree, deleteWorktree, git } from "./git";
import { repoPullRequests } from "./github";
import { emit } from "./ipc";
import { branchName, userMessage } from "./messages";
import * as repoReviewers from "./repoReviewers";
import { diffBlock } from "./reviewers";
import * as reviewRuns from "./reviewRuns";
import { shownWorktrees, stopChat } from "./state";
import { baseOf, defaultBranchOf, reviewDiff } from "./status";
import type { StoredProject } from "./store";

/**
 * PR reviews here (docs/design.md, PR reviewers): every few seconds, each task's branch with a pull request open is looked at
 * for new commits, and each one made after a project's reviewer was is reviewed by it, once: in a worktree of its own off the
 * commit, a review chat there, the app's own reply (no window need show it), its verdict its run's (reviewRuns.ts). Its
 * worktree goes once it's done.
 */
const EVERY = 5000;
/** At most this many review at once; the rest wait for a turn. */
const AT_ONCE = 3;
/** How many of a branch's newest commits are looked at. */
const NEWEST = 10;

type Commit = ReviewRun["commit"] & { at: number };
type Due = { task: string; reviewer: RepoReviewer; commit: Commit };

let looking = false;

/** From now on; what was being reviewed as the app last quit, settled first. */
export function startPrReviews(): void {
  void settleLeft()
    .catch((err: unknown) => console.error("couldn't settle the reviews left going:", err))
    .finally(() => setInterval(() => void look(), EVERY));
}

async function look(): Promise<void> {
  if (looking) return;
  looking = true;
  await lookOnce().catch((err: unknown) => console.error("couldn't look for commits to review:", err));
  looking = false;
}

/** Each project on GitHub's commits due a review, as many as there's room for, started (each once: its run's made first). */
async function lookOnce(): Promise<void> {
  const runs = await reviewRuns.list();
  const reviewed = new Set(runs.map((r) => `${r.reviewerId} ${r.commit.sha}`));
  let room = AT_ONCE - runs.filter((r) => r.review.state === "running").length;
  for (const project of await store.projects()) {
    const repo = project.path && !project.removedAt && room > 0 && (await repoOf(project.path)) ? project.path : null;
    if (!repo) continue;
    for (const due of await dueIn(project, repo)) {
      const key = `${due.reviewer.id} ${due.commit.sha}`;
      if (room <= 0 || reviewed.has(key)) continue;
      reviewed.add(key);
      room--;
      await start(project.id, repo, due);
    }
  }
}

/** A project's tasks' new commits, oldest first, each with each of its reviewers that was made before it. */
async function dueIn(project: StoredProject, repo: string): Promise<Due[]> {
  const reviewers = await repoReviewers.localOf(project.id);
  const open = reviewers.length > 0 ? await openBranches(repo) : new Set<string>();
  if (open.size === 0) return [];
  const defaultBranch = await defaultBranchOf(repo);
  const due: Due[] = [];
  for (const task of await tasksOf(project, open)) {
    for (const commit of await commitsOf(task, defaultBranch)) {
      // Made in the second the reviewer was, or after (a commit's time is in seconds).
      due.push(...reviewers.filter(({ since }) => commit.at >= Math.floor(since / 1000) * 1000).map(({ reviewer }) => ({ task, reviewer, commit })));
    }
  }
  return due;
}

/** The branches whose newest pull request is open (as a worktree's status has it: status.ts). */
async function openBranches(repo: string): Promise<Set<string>> {
  const newest = new Map<string, boolean>();
  // Newest first.
  for (const pr of await repoPullRequests(repo)) if (!newest.has(pr.headRefName)) newest.set(pr.headRefName, pr.state === "OPEN");
  return new Set([...newest].flatMap(([branch, open]) => (open ? [branch] : [])));
}

/** The project's tasks (worktrees with chats, not a task's branches or the repository's own checkout) with a pull request open. */
async function tasksOf(project: StoredProject, open: Set<string>): Promise<string[]> {
  const [worktrees, threads] = await Promise.all([shownWorktrees(project), store.threads()]);
  const withChats = new Set(threads.flatMap((t) => (t.worktreePath && !t.reviewRun && !t.archivedAt ? [t.worktreePath] : [])));
  return worktrees.filter((w) => !w.isMain && !w.task && w.branch !== null && open.has(w.branch) && withChats.has(w.path)).map((w) => w.path);
}

/** A task's own commits since it left its base branch, not merges: its newest few, oldest first. */
async function commitsOf(task: string, defaultBranch: string | null): Promise<Commit[]> {
  const base = await baseOf(task, defaultBranch);
  const out = base ? await git(task, "log", "--no-merges", "-n", String(NEWEST), "--format=%H%x1f%s%x1f%ct%x1e", `${base}..HEAD`).catch(() => "") : "";
  return out
    .split("\x1e")
    .flatMap((record) => {
      const [sha = "", subject = "", at = ""] = record.trim().split("\x1f");
      return sha ? [{ sha, subject, at: Number(at) * 1000 }] : [];
    })
    .reverse();
}

/** Its run made at once (so it's never started twice), then the rest of it as it can be. */
async function start(projectId: string, repo: string, { task, reviewer, commit }: Due): Promise<void> {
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
    worktree = await createWorktree(repo, branchName(`review ${short}`), reviewRuns.worktreesFolder(), { from: run.task, base: run.commit.sha });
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
async function finish(run: ReviewRun, worktree: Worktree | null): Promise<void> {
  const repo = (await store.projects()).find((p) => p.id === run.projectId)?.path;
  if (repo && worktree) await deleteWorktree(repo, worktree).catch((err: unknown) => console.error("couldn't remove a review's worktree:", err));
  const given = (await store.thread(run.chat))?.review;
  await reviewRuns.judge(run.id, () => (given && given.state !== "running" ? given : { state: "none" }));
  emit("state:changed");
}

/** A reply ended: a review chat's, its review's done. */
export async function prReviewEnded(threadId: string): Promise<void> {
  const chat = await store.thread(threadId);
  const run = chat?.reviewRun ? (await reviewRuns.list()).find((r) => r.id === chat.reviewRun) : undefined;
  if (chat && run?.review.state === "running") await finish(run, worktreeOf(chat));
}

/** As the app starts: the reviews it was at as it last quit, done. */
async function settleLeft(): Promise<void> {
  for (const run of (await reviewRuns.list()).filter((r) => r.review.state === "running")) {
    const chat = await store.thread(run.chat);
    await finish(run, chat && worktreeOf(chat));
  }
}

/** A task deleted: its reviews go with it, one going stopped and its worktree removed first. */
export async function forgetTask(task: string): Promise<void> {
  for (const run of (await reviewRuns.list()).filter((r) => r.task === task && r.review.state === "running")) {
    stopChat(run.chat);
    const chat = await store.thread(run.chat);
    await finish(run, chat && worktreeOf(chat));
  }
  await reviewRuns.forget(task);
}
