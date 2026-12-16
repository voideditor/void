import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { isSideChat, type Review, type ReviewWhen, type Thread } from "../shared/types";
import type { ReviewAccess } from "./agent/context";
import { store } from "./data";
import { userMessage } from "./messages";
import { origin } from "./origin";
import { definition } from "./reviewerFiles";
import * as reviewRuns from "./reviewRuns";
import { markTask } from "./shipStore";
import { readSpec, writeSpec } from "./specFiles";
import { baseOf, defaultBranchOf, diffSince } from "./status";

/**
 * A task's reviewers (docs/design.md, A task): agents of its that only read. In its Review (a round: reviewLoop.ts, as its
 * button's mode takes it), each is given the work ("Round N") and ends with finish_review; what fails goes to its Swarm
 * Manager. Its swarm can ask them itself too (run_reviewers), or one of them (message_reviewer).
 */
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
/** As its tab has it: Reviewer N, by when it was made among its task's reviewers. */
export const nameOf = (reviewer: Thread, chats: Thread[]) => `Reviewer ${chats.filter(isReviewer).findIndex((t) => t.id === reviewer.id) + 1}`;
/** A name as an agent gives it: Tests N (as tabs were named for a while) read as Reviewer N. */
const asName = (name: string) => name.trim().replace(/^tests\b/i, "Reviewer");
export const verdict = (reviewer: Thread, review: Review) => store.update(reviewer.id, (t) => void (t.review = review));

/** A task's chats, oldest first: those in its worktree, and those on its branches (not a side chat). */
export async function chatsOf(task: string): Promise<Thread[]> {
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

/**
 * A task's reviewer agents a round asks (those that run here): all but those that review its pull request (ReviewWhen "pr"),
 * which are asked too once it has one open.
 */
export const roundAgents = (chats: Thread[], pr: boolean): Thread[] => chats.filter((t) => runsHere(t) && (pr || t.reviewWhen !== "pr"));

/** The task's work since it left its base branch (the default one; in Push's modes, since its last push: status.ts baseOf), committed or not. */
export async function workOf(task: string): Promise<string> {
  const since = await baseOf(task, await defaultBranchOf(task).catch(() => null));
  return diffSince(task, since ?? "HEAD");
}

/** Changes, as a review's message has them: fenced, cut short past DIFF_SHOWN (the rest's in the worktree, to read). */
function diffBlock(diff: string): string {
  const shown = diff.length > DIFF_SHOWN ? `${diff.slice(0, DIFF_SHOWN)}\n… (cut short: read the rest in the worktree)` : diff;
  return `\`\`\`\`diff\n${shown}\n\`\`\`\``;
}

export const askFor = (work: string) => `Review all the work, against the task's spec and your instructions. Its changes since it left its base branch:\n\n${diffBlock(work)}\n\nEnd with finish_review.`;

export async function startReviews(reviewers: Thread[], text: string): Promise<void> {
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
  // A saved one's: its folder's instructions (its own spec, saved before it had one), then its memories (reviewerFiles.ts).
  const saved = reviewer.repoReviewer ? await definition(reviewer.repoReviewer) : { instructions: null, memories: "" };
  const own = saved.instructions ?? (await specText(reviewer));
  const instructions = saved.memories ? `${own}\n\nYour memories, what the user taught you in earlier reviews:\n\n${saved.memories}` : own;
  return { cwd: found.task, instructions, spec, record: (review) => verdict(reviewer, review) };
}

/**
 * A reviewer agent in a swarm (the Swarm Manager's start_reviewer): a chat in its worktree, beside its manager, its instructions
 * its spec; in Spec mode if new reviewers start in it (`spec`, Settings › Configurations).
 */
export async function makeReviewer(manager: Thread, instructions: string, spec: boolean, link: { when?: ReviewWhen; saved?: string; model?: string } = {}): Promise<Thread> {
  const words = instructions.trim();
  const now = Date.now();
  const { projectId, worktreePath, worktreeLabel } = manager;
  // A saved reviewer's own model, else its manager's.
  const model = link.model ?? manager.model;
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

/** The user wrote in a task's chat: its reviews have their rounds again (its button's marks: ship.ts). */
export async function userWrote(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  const found = thread && (await taskOf(thread));
  // Not a round's going: its number's what it tells the Swarm Manager.
  if (found?.root) await markTask(found.task, (m) => (m.review?.state === "done" ? { ...m, review: { ...m.review, n: 0 } } : m));
}

/** Where and when it reviews, as the Swarm Manager's told. */
function runsOf(r: Thread): string {
  if (r.cloudBot) return "on every pull request";
  return r.reviewWhen === "pr" ? "After a PR opens: here, in the task's Review once its pull request is open" : "After agents finish: here, in every round of the task's Review";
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
  if (picked.length === 0) throw new Error("No reviewer that runs here: add one with start_reviewer, or to the project (its settings' Reviewers).");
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
