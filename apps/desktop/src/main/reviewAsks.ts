import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Review, Thread } from "../shared/types";
import { replyFailed, replyingThreads } from "./ai";
import { deliver } from "./agent/reports";
import { dataFile, store } from "./data";
import { git } from "./git";
import { askBots, botVerdicts } from "./prReviews";
import * as repoReviewers from "./repoReviewers";
import * as reviewRuns from "./reviewRuns";
import { askFor, chatsOf, nameOf, reviewerAgents, reviewersOf, startReviews, verdict, workOf } from "./reviewers";

/**
 * A task's reviewers, run by its Swarm Manager (run_reviewers; docs/design.md, A task): its reviewer agents, each given the
 * work since its base branch, committed or not, and its project's reviewers, the work as it is (its newest commit, or one of
 * its lines not committed: prReviews.ts). Those it names, or all of them. Asked, it's kept (review-asks.json) till each has
 * given its verdict, or it's waited LONGEST; then they all come to the Swarm Manager at once, as its agents' reports do: "[agent
 * report] Reviewers finished", each one's verdict, then what each that failed found. Or its turn waits for them (`wait`).
 */

/** Longest an ask waits on its reviewers (a project reviewer stuck in its queue, say): then it's over with what's in. */
const LONGEST = 30 * 60_000;
/** How often asks are looked at: one the app quit during, or waiting too long. */
const EVERY = 60_000;

/** An ask: its task, its Swarm Manager, the reviewer agents asked, and the project's reviewers asked (by name) of `head`. */
type Ask = { id: string; task: string; manager: string; agents: string[]; bots: string[]; projectId: string; head: string | null; at: number };
const file = dataFile<Ask[]>("review-asks.json", () => []);

/** One reviewer's verdict, by its name (Reviewer N, or the project reviewer's). */
type Verdict = { name: string; review: Review };

/** The project a task's in, by its own chat. */
const projectOf = async (task: string): Promise<string | null> => (await chatsOf(task)).find((t) => t.worktreePath === task && !t.role)?.projectId ?? null;

/** Every reviewer of a task, as its Swarm Manager sees them (list_reviewers): its reviewer agents, then its project's reviewers. */
export async function listed(task: string) {
  const projectId = await projectOf(task);
  const [agents, bots, runs, head] = await Promise.all([reviewersOf(task), projectId ? repoReviewers.localOf(projectId) : [], reviewRuns.list(), git(task, "rev-parse", "HEAD").then((out) => out.trim(), () => "")]);
  return [
    ...agents,
    ...bots.map((b) => {
      const last = runs.filter((r) => r.reviewerId === b.id && r.task === task).sort((x, y) => y.at - x.at)[0];
      return {
        name: b.name,
        kind: "the project's reviewer",
        checks: b.instructions.slice(0, 1000),
        run: "on the work as it is: this branch's newest commit, or its lines not committed",
        reviewing: last?.review.state === "running",
        verdict: last ? { ...last.review, of: last.commit.sha === head ? "the newest commit" : `commit ${last.commit.sha.slice(0, 7)} (${last.commit.subject})` } : null,
      };
    }),
  ];
}

/** Those of a task's reviewers named (or all of them, none named): its reviewer agents, and its project's reviewers that review here. */
async function picked(task: string, names: string[] | undefined) {
  const named = names?.length ? names : null;
  const projectId = await projectOf(task);
  const bots = projectId ? await repoReviewers.localOf(projectId) : [];
  const ours = (await reviewerAgents(task, named)).picked;
  const theirs = named ? bots.filter((b) => named.some((n) => n.trim().toLowerCase() === b.name.toLowerCase())) : bots;
  const known = [...(await reviewersOf(task)).map((r) => r.name), ...bots.map((b) => b.name)];
  const unknown = named?.filter((n) => !known.some((k) => k.toLowerCase() === n.trim().toLowerCase())) ?? [];
  if (unknown.length > 0) throw new Error(`This task has no reviewer ${unknown.join(", ")}: list_reviewers gives their names.`);
  if (ours.length + theirs.length === 0) throw new Error("No reviewer runs here: add one with start_reviewer, or to the project (its settings' Reviewers).");
  return { projectId, agents: ours, bots: theirs };
}

/** The named reviewers (or all) given the task's work now: its reviewer agents its changes, its project's reviewers the work as it is. */
async function start(task: string, manager: string, names: string[] | undefined): Promise<Ask> {
  const { projectId, agents, bots } = await picked(task, names);
  const work = await workOf(task);
  if (!work.trim()) throw new Error("Nothing to review yet: the task's worktree has no changes since its base branch.");
  const head = bots.length > 0 && projectId ? await askBots(projectId, task, bots.map((b) => b.id)) : null;
  await startReviews(agents, askFor(work));
  return { id: randomUUID(), task, manager, agents: agents.map((a) => a.id), bots: head ? bots.map((b) => b.name) : [], projectId: projectId ?? "", head, at: Date.now() };
}

/** An ask's verdicts as they are, and whether it's over: each reviewer agent's reply ended, each project reviewer's verdict in, or it's waited LONGEST. */
async function standing(ask: Ask): Promise<{ over: boolean; verdicts: Verdict[] }> {
  const going = new Set(replyingThreads());
  const chats = await chatsOf(ask.task);
  const agents = ask.agents.flatMap((id) => chats.filter((t) => t.id === id));
  const bots = ask.head && ask.bots.length > 0 ? await botVerdicts(ask.projectId, ask.head, ask.bots) : { going: false, verdicts: [] };
  const late = Date.now() - ask.at > LONGEST;
  const over = late || (!agents.some((t) => going.has(t.id)) && !bots.going);
  // One whose reply ended without its verdict (or couldn't reply) gave none.
  if (over) for (const t of agents) if (!going.has(t.id) && (t.review?.state === "running" || replyFailed(t.id))) await verdict(t, { state: "none" });
  const now = (await Promise.all(agents.map((t) => store.thread(t.id)))).filter((t): t is Thread => t !== null);
  const theirs = ask.bots.map((name) => bots.verdicts.find((v) => v.name === name) ?? { name, review: { state: "none" as const } });
  return { over, verdicts: [...now.map((t) => ({ name: nameOf(t, chats), review: t.review ?? { state: "none" as const } })), ...theirs] };
}

const SAID: Record<Review["state"], string> = { passed: "passed", failed: "failed", none: "gave no verdict", canceled: "was canceled: a newer commit came", running: "is still reviewing" };
const quoted = (text: string) => text.trim().replace(/^/gm, "> ");

/** The verdicts as the Swarm Manager's told them: each one's, then what each that failed found. */
function said(verdicts: Verdict[]) {
  return verdicts.map(({ name, review }) => ({ name, verdict: SAID[review.state], ...("summary" in review && { summary: review.summary }), ...(review.state === "failed" && review.critique && { found: review.critique }) }));
}

/** The report of an ask over: "[agent report] Reviewers finished", each one's verdict, then what each that failed found. */
function reportOf(verdicts: Verdict[]): string {
  const lines = said(verdicts).map((v) => `- ${v.name} ${v.verdict}${v.summary ? `: ${v.summary}` : ""}`);
  const found = said(verdicts).flatMap((v) => (v.found ? ["", `${v.name} found:`, "", quoted(v.found)] : []));
  return ["[agent report] Reviewers finished", "", ...lines, ...found].join("\n");
}

/** One at a time, so an ask's never reported twice by two looks at once. */
let queue: Promise<unknown> = Promise.resolve();
function inOrder(work: () => Promise<void>): Promise<void> {
  const done = queue.then(work, work);
  queue = done.catch((err: unknown) => console.error("couldn't look at the reviews asked:", err));
  return done;
}

/** A reviewer's reply ended, a project reviewer's verdict came, or it's time: each ask that's over reported to its Swarm Manager, and forgotten. */
export function look(): Promise<void> {
  return inOrder(async () => {
    for (const ask of await file.read()) {
      const { over, verdicts } = await standing(ask);
      if (!over) continue;
      await file.change((all) => all.filter((a) => a.id !== ask.id));
      await deliver(ask.manager, reportOf(verdicts), false);
    }
  });
}

/** From now on (and now): the asks looked at every so often, for those the app quit during and those that waited too long. */
export function watchAsks(): void {
  void look();
  setInterval(() => void look(), EVERY);
}

/**
 * run_reviewers: the reviewers named (or all) given the work now. Their verdicts come to the Swarm Manager once they're all in
 * (look); or, waited for (`wait`), as this call's result, or as they are at `timeoutMs` (or once its turn's stopped).
 */
export async function runReviewers(task: string, manager: string, how: { names: string[] | undefined; wait: boolean; timeoutMs: number; signal: AbortSignal }) {
  const ask = await start(task, manager, how.names);
  const chats = await chatsOf(task);
  const names = [...chats.filter((t) => ask.agents.includes(t.id)).map((t) => nameOf(t, chats)), ...ask.bots];
  if (!how.wait) {
    await file.change((all) => [...all, ask]);
    return { reviewing: names, note: "Their verdicts come to you together once they're all in ([agent report] Reviewers finished): go on, or end your turn." };
  }
  const end = Date.now() + how.timeoutMs;
  for (;;) {
    const now = await standing(ask);
    if (now.over || Date.now() > end || how.signal.aborted) return { verdicts: said(now.verdicts) };
    await delay(1000);
  }
}
