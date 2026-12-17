import { roundsOf, type ReviewMark, type ShipSettings } from "../shared/ship";
import { isHiddenChat, isSideChat, type Review, type Thread } from "../shared/types";
import { store } from "./data";
import { git } from "./git";
import { askBots, botVerdicts } from "./prReviews";
import * as repoReviewers from "./repoReviewers";
import { markTask, shipState } from "./shipStore";
import { say } from "./state";
import { baseOf, defaultBranchOf, diffSince, workSign } from "./status";

/**
 * A task's Review (docs/design.md, Ship button): a round of all its reviewers, its project's PR reviewers that review here,
 * taken as its button's mode says (ship.ts: by itself once its swarm's all done, or by your click). They're asked of its
 * newest commit; once every one's given its verdict, what failed goes back to its Swarm Manager in one message: to fix (Fix
 * failures on, its rounds not all had: then, its turn over, another round), or to say. A round passed says nothing: the
 * button goes on.
 */

/** Longest a round waits on its project's reviewers (one stuck in its queue, say): then it's over with what's in. */
const LONGEST = 30 * 60_000;

/** One reviewer's verdict in a round, by its name. */
type Verdict = { name: string; review: Review };

/** A task's chats, oldest first: those in its worktree, and those on its branches (not a side chat, nor one hidden: isHiddenChat). */
async function chatsOf(task: string): Promise<Thread[]> {
  const { branches } = await store.layout();
  const inTask = (t: Thread) => !t.archivedAt && !isSideChat(t) && !isHiddenChat(t) && t.worktreePath !== null && (t.worktreePath === task || branches[t.worktreePath] === task);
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

/** The user wrote in a task's chat: its reviews have their rounds again (its button's marks: ship.ts). */
export async function userWrote(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  const found = thread && (await taskOf(thread));
  // Not a round's going: its number's what it tells the Swarm Manager.
  if (found?.root) await markTask(found.task, (m) => (m.review?.state === "done" ? { ...m, review: { ...m.review, n: 0 } } : m));
}

/** The task's work since it left its base branch (the default one; in Push's modes, since its last push: status.ts baseOf), committed or not. */
async function workOf(task: string): Promise<string> {
  const since = await baseOf(task, await defaultBranchOf(task).catch(() => null));
  return diffSince(task, since ?? "HEAD");
}

/**
 * A round begun for the task's work as it is, its number the next after a round that failed (else 1): false with no one
 * to ask or nothing changed since its base branch. `settings`: the mode's that took it by itself (what fails goes back to
 * be fixed while it has rounds left, Fix failures on), none for your click (what fails is said).
 */
export async function startRound(task: string, projectId: string, settings: ShipSettings | null): Promise<boolean> {
  const bots = await repoReviewers.localOf(projectId);
  if (bots.length === 0 || !(await workOf(task)).trim()) return false;
  const [sign, head] = await Promise.all([workSign(task), git(task, "rev-parse", "HEAD").then((out) => out.trim(), () => "")]);
  // Counted on from a round that failed; a round passed, a skip, or the user's message since (n 0) starts the count again.
  const last = (await shipState()).marks[task]?.review;
  const n = (last?.state === "done" && last.failed.length > 0 ? last.n : 0) + 1;
  const fixes = settings?.fix === true;
  const fix = fixes && n < roundsOf(settings);
  const round: ReviewMark = { state: "going", n, sign, head, at: Date.now(), bots: bots.map((b) => b.name), fix, ...(fixes && !fix && { last: true as const }) };
  await markTask(task, (m) => ({ ...m, review: round }));
  await askBots(projectId, task);
  return true;
}

/**
 * Whether the task's round going is over now (a reviewer's verdict came, its swarm's turn over, or it's looked at): each of
 * its reviewers' verdict in (or waited on LONGEST). Over, it's kept (the work it reviewed, who failed it), and what failed
 * goes to the Swarm Manager. False if none's going or it isn't over.
 */
export async function roundOver(task: string, projectId: string): Promise<boolean> {
  const round = (await shipState()).marks[task]?.review;
  if (round?.state !== "going") return false;
  const bots = round.bots.length > 0 && round.head ? await botVerdicts(projectId, round.head, round.bots) : { going: false, verdicts: [] };
  if (bots.going && Date.now() - round.at < LONGEST) return false;
  const failed = bots.verdicts.filter((v) => v.review.state === "failed");
  await markTask(task, (m) => ({ ...m, review: { state: "done", n: round.n, sign: round.sign, head: round.head, failed: failed.map((v) => v.name) } }));
  const root = (await chatsOf(task)).find((t) => t.worktreePath === task && !t.role);
  if (root && failed.length > 0) await say(root.id, feedback(round, failed));
  return true;
}

/** What failed, as the Swarm Manager's told it: each reviewer's summary and what it found; then to fix it, or to say it. */
function feedback(round: Extract<ReviewMark, { state: "going" }>, failed: Verdict[]): string {
  const found = failed.map(({ name, review }) => (review.state === "failed" ? `${name}: ${review.summary}${review.critique ? `\n\n${review.critique}` : ""}` : name)).join("\n\n");
  const then = round.fix ? "Fix them and commit: once your turn's over, they review it again." : `Don't fix them unless the user asks: say what fails.${round.last ? " That was its last round (Max loops)." : ""}`;
  return `Reviewers found problems (round ${round.n})\n\n${found}\n\n${then}`;
}
