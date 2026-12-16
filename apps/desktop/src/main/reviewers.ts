import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { isSideChat, type Review, type ReviewWhen, type Thread } from "../shared/types";
import type { ReviewAccess } from "./agent/context";
import { exec } from "./children";
import { git } from "./git";
import { repoPullRequests } from "./github";
import { store } from "./data";
import { userMessage } from "./messages";
import { origin } from "./origin";
import * as reviewRuns from "./reviewRuns";
import { readSpec, writeSpec } from "./specFiles";
import { defaultBranchOf, diffSince } from "./status";

/**
 * A task's reviewers (docs/design.md, A task): agents of its that only read. Once its other chats have all finished and its
 * work has changed, each is given the work ("Round N") and ends with finish_review; what fails goes to its Swarm Manager, round
 * after round, till they pass or it's had ROUNDS (counted again from the user's next message in the task).
 */
const ROUNDS = 3;
/** How much of the diff a reviewer's message has: it reads the rest in the worktree. */
const DIFF_SHOWN = 60_000;

/** What reviews need of the app's replies (main.ts gives it, as the app starts). */
interface Replies {
  /** Says `text` in the chat, as the user's, and has it replied to. */
  say: (threadId: string, text: string) => Promise<void>;
  replying: () => string[];
  failed: (threadId: string) => boolean;
}
let replies: Replies;
export const registerReviews = (given: Replies): void => void (replies = given);

const isReviewer = (t: Thread) => t.role === "reviewer";
/** One on every pull request runs in the cloud instead. */
const runsHere = (t: Thread) => isReviewer(t) && !t.cloudBot;
/** Those that review once the other agents finish, and those that review its pull request (ReviewWhen). */
const onFinish = (t: Thread) => runsHere(t) && t.reviewWhen !== "pr";
const onPr = (t: Thread) => runsHere(t) && t.reviewWhen === "pr";
/** How often tasks' pull requests are looked at, for their reviewers. */
const PR_EVERY = 15_000;
/** As its tab has it: Reviewer N, by when it was made among its task's reviewers. */
const nameOf = (reviewer: Thread, chats: Thread[]) => `Reviewer ${chats.filter(isReviewer).findIndex((t) => t.id === reviewer.id) + 1}`;
/** A name as an agent gives it: Tests N (as tabs were named for a while) read as Reviewer N. */
const asName = (name: string) => name.trim().replace(/^tests\b/i, "Reviewer");
const verdict = (reviewer: Thread, review: Review) => store.update(reviewer.id, (t) => void (t.review = review));

/** A task's chats, oldest first: those in its worktree, and those on its branches (not a side chat). */
async function chatsOf(task: string): Promise<Thread[]> {
  const { branches } = await store.layout();
  const inTask = (t: Thread) => !t.archivedAt && !isSideChat(t) && t.worktreePath !== null && (t.worktreePath === task || branches[t.worktreePath] === task);
  return (await store.threads()).filter(inTask).sort((a, b) => a.createdAt - b.createdAt);
}

/** The task a chat's in (its worktree, or a branch's task), its chats, and its Swarm Manager: its first chat with no role. */
export async function taskOf(thread: Thread) {
  // A side chat's no part of its task's reviews: its replies start no round, and what's written in it resets none.
  if (!thread.worktreePath || isSideChat(thread)) return null;
  const task = (await store.layout()).branches[thread.worktreePath] ?? thread.worktreePath;
  const chats = await chatsOf(task);
  return { task, chats, root: chats.find((t) => t.worktreePath === task && !t.role) };
}

/** A chat's spec as it is (its file); else what the user first said in it. */
const specText = async (thread: Thread) => ((await readSpec(thread.id)) ?? thread.messages.find((m) => m.role === "user")?.text ?? "").trim();

/** The task's work since it left its base branch (the default one), committed or not. */
async function workOf(task: string): Promise<string> {
  const base = await defaultBranchOf(task).catch(() => null);
  const since = base ? (await exec("git", ["merge-base", "HEAD", base], { cwd: task }).catch(() => null))?.stdout.trim() : null;
  return diffSince(task, since || "HEAD");
}

/** Changes, as a review's message has them: fenced, cut short past DIFF_SHOWN (the rest's in the worktree, to read). */
function diffBlock(diff: string): string {
  const shown = diff.length > DIFF_SHOWN ? `${diff.slice(0, DIFF_SHOWN)}\n… (cut short: read the rest in the worktree)` : diff;
  return `\`\`\`\`diff\n${shown}\n\`\`\`\``;
}

const askFor = (work: string) => `Review all the work, against the task's spec and your instructions. Its changes since it left its base branch:\n\n${diffBlock(work)}\n\nEnd with finish_review.`;

async function startReviews(reviewers: Thread[], text: string): Promise<void> {
  for (const r of reviewers) await verdict(r, { state: "running" });
  await Promise.all(reviewers.map((r) => replies.say(r.id, text)));
}

/**
 * A reviewer's reply's: the task's worktree to read, its own instructions and the task's spec, and where its verdict goes. A
 * PR reviewer's review chat's: its own worktree, its reviewer's instructions and the commit (reviewRuns.ts).
 */
export async function reviewAccess(reviewer: Thread): Promise<ReviewAccess | null> {
  if (reviewer.reviewRun) return reviewRuns.access(reviewer);
  const found = isReviewer(reviewer) ? await taskOf(reviewer) : null;
  if (!found) return null;
  const spec = found.root ? await specText(found.root) : "";
  return { cwd: found.task, instructions: await specText(reviewer), spec, record: (review) => verdict(reviewer, review) };
}

/**
 * A reviewer agent in a swarm (the Swarm Manager's start_reviewer): a chat in its worktree, beside its manager, its instructions
 * its spec; in Spec mode if new reviewers start in it (`spec`, Settings › Configurations).
 */
export async function makeReviewer(manager: Thread, instructions: string, spec: boolean, link: { when?: ReviewWhen; saved?: string } = {}): Promise<Thread> {
  const words = instructions.trim();
  const now = Date.now();
  const { projectId, worktreePath, worktreeLabel, model } = manager;
  const thread: Thread = {
    id: randomUUID(),
    projectId,
    worktreePath,
    worktreeLabel,
    title: "Reviewer",
    createdAt: now,
    updatedAt: now,
    mode: spec ? "spec" : "legacy",
    role: "reviewer",
    ...(link.when === "pr" && { reviewWhen: "pr" as const }),
    ...(link.saved !== undefined && { repoReviewer: link.saved }),
    ...(model !== undefined && { model }),
    ...(await origin(manager)),
    // What it checks: its first message, as a task's is (and its spec file, which its reviews read).
    messages: words ? [userMessage(words, [], now, [])] : [],
  };
  await writeSpec(thread.id, `${words}\n`);
  await store.saveThread(thread);
  return thread;
}

/** A chat's reply ended. A review's: once they're all in, what failed goes on. Any other: once the task's chats are all done, a round. */
export async function replyEnded(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  const found = thread && (await taskOf(thread));
  const root = found?.root;
  const reviewers = found?.chats.filter(runsHere) ?? [];
  if (!thread || !found || !root || reviewers.length === 0) return;
  const going = new Set(replies.replying());
  if (thread.role === "reviewer" && root.reviewing) {
    const inRound = reviewers.filter((r) => root.reviewingWith?.includes(r.id) ?? true);
    if (!inRound.some((r) => going.has(r.id))) await reviewed(root, found.chats, inRound);
  } else if (!root.reviewing && !found.chats.some((t) => going.has(t.id))) await round(found.task, root, reviewers.filter(onFinish));
}

/** Each reviewer given the work, unless it hasn't changed since the last round or the task's had its rounds. */
async function round(task: string, root: Thread, reviewers: Thread[]): Promise<void> {
  const work = await workOf(task);
  const key = createHash("sha1").update(work).digest("hex");
  const count = (root.reviewRound ?? 0) + 1;
  if (reviewers.length === 0 || !work.trim() || root.reviewedWork === key || count > ROUNDS) return;
  await store.update(root.id, (t) => Object.assign(t, { reviewing: true, reviewingWith: reviewers.map((r) => r.id), reviewedWork: key, reviewRound: count }));
  await startReviews(reviewers, `Round ${count}\n\n${askFor(work)}`);
}

/** From now on: each task with reviewers of its pull request looked at every so often (prRound). */
export function watchPullRequestReviews(): void {
  setInterval(() => void prRounds().catch((err: unknown) => console.error("couldn't look at tasks' pull requests for their reviewers:", err)), PR_EVERY);
}

async function prRounds(): Promise<void> {
  const one = new Map<string, Thread>();
  for (const t of await store.threads()) if (onPr(t) && !t.archivedAt && t.worktreePath && !one.has(t.worktreePath)) one.set(t.worktreePath, t);
  for (const reviewer of one.values()) await prRound(reviewer);
}

/**
 * Its task's reviewers of its pull request given the work once it's open, its agents all done, and again on each new commit
 * (each once), as a round is: what fails goes to its Swarm Manager, and they count toward its ROUNDS.
 */
async function prRound(reviewer: Thread): Promise<void> {
  const found = await taskOf(reviewer);
  const root = found?.root;
  const reviewers = found?.chats.filter(onPr) ?? [];
  const going = new Set(replies.replying());
  if (!found || !root || root.reviewing || reviewers.length === 0 || found.chats.some((t) => going.has(t.id))) return;
  const pr = await newPrCommit(found.task, root);
  const count = (root.reviewRound ?? 0) + 1;
  const work = pr ? await workOf(found.task) : "";
  if (!pr || !work.trim() || count > ROUNDS) return;
  await store.update(root.id, (t) => Object.assign(t, { reviewing: true, reviewingWith: reviewers.map((r) => r.id), prReviewedHead: pr.head, reviewRound: count }));
  await startReviews(reviewers, `Pull request #${pr.number}, round ${count}\n\n${askFor(work)}`);
}

/** The task's pull request, open, and its worktree's commit, if its reviewers haven't had it yet; else null. */
async function newPrCommit(task: string, root: Thread): Promise<{ number: number; head: string } | null> {
  const repo = (await store.projects()).find((p) => p.id === root.projectId && !p.removedAt)?.path;
  const [branch, head] = await Promise.all(["symbolic-ref --short HEAD", "rev-parse HEAD"].map((args) => git(task, ...args.split(" ")).then((out) => out.trim(), () => "")));
  if (!repo || !branch || !head || root.prReviewedHead === head) return null;
  const open = (await repoPullRequests(repo)).find((pr) => pr.headRefName === branch && pr.state === "OPEN");
  return open ? { number: open.number, head } : null;
}

/** Where and when it reviews, as the Swarm Manager's told. */
function runsOf(r: Thread): string {
  if (r.cloudBot) return "on every pull request";
  return r.reviewWhen === "pr" ? "here, once the task's pull request is open, and on each new commit" : "here, once the other agents finish";
}

/** What failed goes to the Swarm Manager (a reviewer that gave no verdict: none). */
async function reviewed(root: Thread, chats: Thread[], reviewers: Thread[]): Promise<void> {
  await store.update(root.id, (t) => {
    t.reviewing = false;
    delete t.reviewingWith;
  });
  for (const r of reviewers) if (r.review?.state === "running") await verdict(r, { state: "none" });
  const found = reviewers.flatMap((r) => (r.review?.state === "failed" ? [`${nameOf(r, chats)}: ${r.review.summary}${r.review.critique ? `\n\n${r.review.critique}` : ""}`] : []));
  if (found.length > 0) await replies.say(root.id, `Reviewers found problems (round ${root.reviewRound ?? 1})\n\n${found.join("\n\n")}\n\nFix them.`);
}

/** The user wrote in a task's chat: its reviews have their rounds again. */
export async function userWrote(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  const root = thread && (await taskOf(thread))?.root;
  if (root?.reviewRound) await store.update(root.id, (t) => void (t.reviewRound = 0));
}

/** A task's reviewers, as its Swarm Manager sees them. */
export async function reviewersOf(task: string) {
  const chats = await chatsOf(task);
  const going = new Set(replies.replying());
  return chats.filter(isReviewer).map((r) => ({
    name: nameOf(r, chats),
    runs: runsOf(r),
    reviewing: going.has(r.id),
    verdict: r.review ?? null,
    lastReply: [...r.messages].reverse().find((m) => m.role === "assistant")?.text.slice(0, 4000) ?? "",
  }));
}

export async function messageReviewer(task: string, name: string, text: string): Promise<void> {
  const chats = await chatsOf(task);
  const reviewer = chats.find((t) => isReviewer(t) && nameOf(t, chats) === asName(name));
  if (!reviewer) throw new Error(`This task has no ${name}: list_reviewers gives their names.`);
  await replies.say(reviewer.id, text);
}

/** The Swarm Manager's ask, as often as it likes: its reviewers that run here (those named, else all) given the work now, and once each has answered, their verdicts. */
export async function runReviewers(task: string, names: string[] | undefined, signal: AbortSignal, timeoutMs: number): Promise<{ name: string; verdict: Review }[]> {
  const chats = await chatsOf(task);
  const picked = chats.filter((t) => runsHere(t) && (!names?.length || names.map(asName).includes(nameOf(t, chats))));
  if (picked.length === 0) throw new Error("No reviewer that runs here: add one with start_reviewer.");
  const work = await workOf(task);
  if (!work.trim()) throw new Error("Nothing to review yet: the task's worktree has no changes since its base branch.");
  await startReviews(picked, askFor(work));
  const end = Date.now() + timeoutMs;
  for (;;) {
    const now = (await Promise.all(picked.map((r) => store.thread(r.id)))).filter((t) => t !== null);
    const going = new Set(replies.replying());
    const answered = now.every((t) => !going.has(t.id) && (t.messages.at(-1)?.role === "assistant" || replies.failed(t.id)));
    if (answered || Date.now() > end || signal.aborted) return now.map((t) => ({ name: nameOf(t, chats), verdict: t.review?.state === "running" ? { state: "none" } : (t.review ?? { state: "none" }) }));
    await delay(1000);
  }
}
