import { roundsOf, type ReviewMark, type ShipSettings } from "../shared/ship";
import type { Review, Thread } from "../shared/types";
import { replyFailed, replyingThreads } from "./ai";
import { store } from "./data";
import { git } from "./git";
import { askBots, botVerdicts } from "./prReviews";
import * as repoReviewers from "./repoReviewers";
import { askFor, chatsOf, nameOf, roundAgents, startReviews, verdict, workOf } from "./reviewers";
import { markTask, shipState } from "./shipStore";
import { say } from "./state";
import { workSign } from "./status";

/**
 * A task's Review (docs/design.md, Ship button): a round of all its reviewers that review here, taken as its button's mode
 * says (ship.ts: by itself once its swarm's all done, or by your click). Its reviewer agents are given its work, committed
 * or not ("Round N", its diff), and its project's reviewers its newest commit; once every one's given its verdict, what
 * failed goes back to its Swarm Manager in one message: to fix (Fix failures on, its rounds not all had: then, its turn
 * over, another round), or to say. A round passed says nothing: the button goes on.
 */

/** Longest a round waits on its project's reviewers (one stuck in its queue, say): then it's over with what's in. */
const LONGEST = 30 * 60_000;

/** One reviewer's verdict in a round, by its name (Reviewer N, or the project reviewer's). */
type Verdict = { name: string; review: Review };

/**
 * A round begun for the task's work as it is, its number the next after a round that failed (else 1): false with no one
 * to ask or nothing changed since its base branch. `settings`: the mode's that took it by itself (what fails goes back to be
 * fixed while it has rounds left, Fix failures on), none for your click (what fails is said); `pr`: its pull request's open,
 * so the reviewer agents that review it are asked too.
 */
export async function startRound(task: string, projectId: string, how: { settings: ShipSettings | null; pr: boolean }): Promise<boolean> {
  const chats = await chatsOf(task);
  const agents = roundAgents(chats, how.pr);
  const bots = await repoReviewers.localOf(projectId);
  const work = agents.length + bots.length > 0 ? await workOf(task) : "";
  if (!work.trim()) return false;
  const [sign, head] = await Promise.all([workSign(task), git(task, "rev-parse", "HEAD").then((out) => out.trim(), () => "")]);
  // Counted on from a round that failed; a round passed, a skip, or the user's message since (n 0) starts the count again.
  const last = (await shipState()).marks[task]?.review;
  const n = (last?.state === "done" && last.failed.length > 0 ? last.n : 0) + 1;
  const fixes = how.settings?.fix === true;
  const fix = fixes && how.settings !== null && n < roundsOf(how.settings);
  const round: ReviewMark = { state: "going", n, sign, head, at: Date.now(), agents: agents.map((a) => a.id), bots: bots.map((b) => b.name), fix, ...(fixes && !fix && { last: true as const }) };
  await markTask(task, (m) => ({ ...m, review: round }));
  if (bots.length > 0) await askBots(projectId, task);
  await startReviews(agents, `Round ${n}\n\n${askFor(work)}`);
  return true;
}

/**
 * Whether the task's round going is over now (a reviewer's reply ended, a project reviewer's verdict came, its swarm's turn
 * over): each reviewer agent's reply ended and each project reviewer's verdict in (or waited on LONGEST). Over, it's kept
 * (the work it reviewed, who failed it), and what failed goes to the Swarm Manager. False if none's going or it isn't over.
 */
export async function roundOver(task: string, projectId: string): Promise<boolean> {
  const round = (await shipState()).marks[task]?.review;
  if (round?.state !== "going") return false;
  const going = new Set(replyingThreads());
  const agents = (await Promise.all(round.agents.map((id) => store.thread(id)))).filter((t): t is Thread => t !== null && !t.archivedAt);
  if (agents.some((t) => going.has(t.id))) return false;
  const bots = round.bots.length > 0 && round.head ? await botVerdicts(projectId, round.head, round.bots) : { going: false, verdicts: [] };
  if (bots.going && Date.now() - round.at < LONGEST) return false;
  const chats = await chatsOf(task);
  // One that ended its reply without its verdict (or couldn't reply) gave none.
  for (const t of agents) if (t.review?.state === "running" || replyFailed(t.id)) await verdict(t, { state: "none" });
  const given = (await Promise.all(agents.map((t) => store.thread(t.id)))).flatMap((t): Verdict[] => (t?.review ? [{ name: nameOf(t, chats), review: t.review }] : []));
  const failed = [...given, ...bots.verdicts].filter((v) => v.review.state === "failed");
  await markTask(task, (m) => ({ ...m, review: { state: "done", n: round.n, sign: round.sign, head: round.head, failed: failed.map((v) => v.name) } }));
  const root = chats.find((t) => t.worktreePath === task && !t.role);
  if (root && failed.length > 0) await say(root.id, feedback(round, failed));
  return true;
}

/** What failed, as the Swarm Manager's told it: each reviewer's summary and what it found; then to fix it, or to say it. */
function feedback(round: Extract<ReviewMark, { state: "going" }>, failed: Verdict[]): string {
  const found = failed.map(({ name, review }) => (review.state === "failed" ? `${name}: ${review.summary}${review.critique ? `\n\n${review.critique}` : ""}` : name)).join("\n\n");
  const then = round.fix ? "Fix them and commit: once your turn's over, they review it again." : `Don't fix them unless the user asks: say what fails.${round.last ? " That was its last round (Max loops)." : ""}`;
  return `Reviewers found problems (round ${round.n})\n\n${found}\n\n${then}`;
}
