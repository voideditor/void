import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { asTyped, barelyWritten, isNewBot } from "../shared/instructions";
import type { RepoReviewer, Review } from "../shared/types";
import type { TaskLead } from "./agent/context";
import { report } from "./agent/reports";
import { nameNewBot } from "./botNames";
import { dataFile } from "./data";
import { git } from "./git";
import { askBots, onVerdict, pendingReview, startPrReviews } from "./prReviews";
import * as repoReviewers from "./repoReviewers";
import * as reviewRuns from "./reviewRuns";
import { stateChanged } from "./state";
import { repoDefaultBranch } from "./branches";

/**
 * The Main agent's run_reviewers asks. Keep the exact PR reviewer IDs and commits queued for each request so a
 * rename, a new commit, or another request in the meantime can't substitute a different verdict. A waiting caller
 * gets the results directly. Otherwise the manager gets one report when all the requested runs finish.
 */
const LONGEST = 30 * 60_000;
const EVERY = 60_000;

type Target = { id: string; name: string; sha: string };
type Ask = { id: string; projectId: string; manager: string; targets: Target[]; at: number };
type Verdict = { name: string; review: Review; commit?: string };
const file = dataFile<Ask[]>("review-asks.json", () => []);

/**
 * A review bot's instructions, by its name, written by a Main agent (set_reviewer_instructions: a session its onboarding's
 * Build for me started, the user having agreed to them), its page showing them at once; one made for it, still called New
 * bot, named from them.
 */
export async function writeInstructions(projectId: string, name: string, instructions: string) {
  const text = instructions.trim();
  if (!text) throw new Error("Give its instructions in full.");
  const bot = (await repoReviewers.localOf(projectId)).find((b) => b.name.toLowerCase() === name.trim().toLowerCase());
  if (!bot) throw new Error(`This project has no PR review named ${name}: use a name from list_reviewers.`);
  await repoReviewers.setInstructions(bot.id, text);
  stateChanged();
  void nameNewBot(bot.id);
  const renamed = isNewBot(bot.name) && !barelyWritten(text) ? " It's being named from them: list_reviewers has its new name in a moment." : "";
  return { saved: bot.name, note: `Saved: its page shows them, and its reviews follow them from now on.${renamed}` };
}

/** Keep the Main agent's prompt and list_reviewers in sync. Look up the default only when a bot needs it. */
async function targets({ projectId, repo }: TaskLead) {
  const bots = await repoReviewers.localOf(projectId);
  const fallback = bots.some((b) => !b.mergeInto) ? await repoDefaultBranch(repo).catch(() => null) : null;
  return bots.map((bot) => ({ bot, branch: bot.mergeInto ?? fallback }));
}

/** One with nothing to check yet (its board's Bots' + makes it, its instructions written after) isn't run till it has. */
const isWritten = (bot: RepoReviewer) => asTyped(bot.instructions).trim() !== "";

export async function botsOf(lead: TaskLead) {
  return (await targets(lead)).filter(({ bot }) => isWritten(bot)).map(({ bot, branch }) => ({ name: bot.name, branch }));
}

export async function listed(lead: TaskLead) {
  const { task } = lead;
  const [bots, runs, head] = await Promise.all([targets(lead), reviewRuns.list(), git(task, "rev-parse", "HEAD").then((out) => out.trim(), () => "")]);
  return bots.map(({ bot, branch }) => {
    const last = runs.filter((r) => r.reviewerId === bot.id && r.task === task).at(-1);
    return {
      name: bot.name,
      checks: bot.instructions.slice(0, 1000),
      runs: branch ? `before work is merged into ${branch}` : "before work is merged",
      reviewing: last?.review.state === "running",
      verdict: last ? { ...last.review, of: last.commit.sha === head ? "the newest commit" : `commit ${last.commit.sha.slice(0, 7)} (${last.commit.subject})` } : null,
    };
  });
}

async function picked(projectId: string, names: string[] | undefined) {
  const bots = await repoReviewers.localOf(projectId);
  if (!bots.length) throw new Error("This project has no PR reviews. Create one on its board first.");
  if (!names?.length) {
    const written = bots.filter(isWritten);
    if (!written.length) throw new Error("This project's PR reviews have no instructions yet. Write them on their pages first.");
    return written;
  }
  const wanted = new Set(names.map((n) => n.trim().toLowerCase()));
  const selected = bots.filter((b) => wanted.has(b.name.toLowerCase()));
  for (const bot of selected) wanted.delete(bot.name.toLowerCase());
  if (wanted.size) throw new Error(`Unknown PR review ${[...wanted].join(", ")}. Use list_reviewers for their names.`);
  // Named or not, one with nothing written yet isn't run: its verdict, a check of nothing, would stand for the commit once
  // it has instructions (verdicts are kept by bot and commit).
  const blank = selected.filter((b) => !isWritten(b));
  if (blank.length) throw new Error(`${blank.map((b) => b.name).join(", ")}: no instructions yet. Write them on its page first, or leave it out.`);
  return selected;
}

async function standing(ask: Ask): Promise<{ over: boolean; verdicts: Verdict[] }> {
  const [runs, bots] = await Promise.all([reviewRuns.list(), repoReviewers.localOf(ask.projectId)]);
  const active = new Set(bots.map((b) => b.id));
  const byKey = new Map(runs.map((r) => [reviewRuns.keyOf(r.reviewerId, r.commit.sha), r.review]));
  const taken = await reviewRuns.reviewed(runs);
  const several = new Set(ask.targets.map((t) => t.sha)).size > 1;
  const verdicts = ask.targets.map(({ id, name, sha }): Verdict => {
    const key = reviewRuns.keyOf(id, sha);
    // A run waiting for a slot has no record yet. A deleted bot, deleted task or interrupted queue won't get one.
    const queued = active.has(id) && !taken.has(key) && pendingReview(ask.projectId, sha, id);
    return { name, review: byKey.get(key) ?? { state: queued ? "running" : "none" }, ...(several && { commit: sha }) };
  });
  const over = Date.now() - ask.at >= LONGEST || verdicts.every((v) => v.review.state !== "running");
  return { over, verdicts };
}

const SAID: Record<Review["state"], string> = { passed: "passed", failed: "failed", none: "gave no verdict", canceled: "was canceled: a newer commit came", running: "is still reviewing" };
const quoted = (text: string) => text.trim().replace(/^/gm, "> ");

/** The verdicts as the Main agent's told them: each one's, then what each that failed found. */
function said(verdicts: Verdict[]) {
  return verdicts.map(({ name, review, commit }) => ({ name, ...(commit && { commit }), verdict: SAID[review.state], ...("summary" in review && { summary: review.summary }), ...(review.state === "failed" && review.critique && { found: review.critique }) }));
}

/** The report of an ask over: "[agent report] Review bots finished", each one's verdict, then what each that failed found. */
function reportOf(verdicts: Verdict[]): string {
  const results = said(verdicts).map((v) => ({ ...v, name: v.commit ? `${v.name} (${v.commit.slice(0, 7)})` : v.name }));
  const lines = results.map((v) => `- ${v.name} ${v.verdict}${v.summary ? `: ${v.summary}` : ""}`);
  const found = results.flatMap((v) => (v.found ? ["", `${v.name} found:`, "", quoted(v.found)] : []));
  return ["[agent report] Review bots finished", "", ...lines, ...found].join("\n");
}

/** One at a time, so an ask's never reported twice by two looks at once. */
let queue: Promise<unknown> = Promise.resolve();
function inOrder(work: () => Promise<void>): Promise<void> {
  const done = queue.then(work, work);
  queue = done.catch((err: unknown) => console.error("couldn't look at the reviews asked:", err));
  return done;
}

/** Called on each verdict and as soon as a request is saved, even when all its runs are cached. */
export function look(): Promise<void> {
  return inOrder(async () => {
    for (const ask of await file.read()) {
      const { over, verdicts } = await standing(ask);
      if (!over) continue;
      await file.change((all) => all.filter((a) => a.id !== ask.id));
      await report(ask.manager, ask.id, Date.now(), reportOf(verdicts));
    }
  });
}

export function watchAsks(): void {
  void look();
  setInterval(() => void look(), EVERY);
}

export async function runReviewers({ task, projectId }: TaskLead, manager: string, how: { names: string[] | undefined; wait: boolean; timeoutMs: number; signal: AbortSignal }) {
  const bots = await picked(projectId, how.names);
  // Include the requested tip even if cached, plus every outstanding run on other commits. Old verdicts on historical
  // commits shouldn't be reported again as findings on the current version.
  const done = await reviewRuns.reviewed((await reviewRuns.list()).filter((r) => r.review.state !== "running"));
  const commits = await askBots(projectId, task, bots.map((b) => b.id));
  const targets = commits.flatMap((sha, i) => bots.flatMap(({ id, name }) => (i === 0 || !done.has(reviewRuns.keyOf(id, sha)) ? [{ id, name, sha }] : [])));
  const ask: Ask = { id: randomUUID(), projectId, manager, targets, at: Date.now() };
  if (!how.wait) {
    await file.change((all) => [...all, ask]);
    void look();
    return { reviewing: bots.map((b) => b.name), note: "Their verdicts come to you together once they're all in ([agent report] Review bots finished)." };
  }
  const end = Date.now() + how.timeoutMs;
  for (;;) {
    const now = await standing(ask);
    if (now.over || Date.now() >= end || how.signal.aborted) return { verdicts: said(now.verdicts) };
    await delay(1000);
  }
}

/** PR reviews started (prReviews.ts), and the Main agents' asks of them watched: a verdict in, the reviews an ask waits on may all be. */
export function startReviewAsks(): void {
  startPrReviews();
  onVerdict(() => void look());
  watchAsks();
}
