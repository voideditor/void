import type { RepoReviewer, Review, ReviewRun } from "../shared/types";
import { Tip } from "./Tip";
import { BotIcon } from "./ui/BotIcon";

/** How a task's review bots stand: each bot's newest verdict on it, how many passed, and whether any's still reviewing. */
export interface Tally {
  passed: number;
  failed: number;
  running: boolean;
  verdicts: { name: string; review: Review }[];
}

/**
 * A task's review bots' newest verdicts (its worktree's runs: its agents' commits' too, as runs are their task's), one to each
 * of its project's bots that has run on it; a canceled run (a newer commit came) is skipped for the one before it. None run,
 * null: nothing shows.
 */
export function tallyOf(task: string | null, projectId: string | null, runs: readonly ReviewRun[], bots: readonly RepoReviewer[]): Tally | null {
  if (!task || !projectId) return null;
  const newest = new Map<string, ReviewRun>();
  for (const run of runs) {
    if (run.task !== task || run.review.state === "canceled") continue;
    const was = newest.get(run.reviewerId);
    if (!was || run.at >= was.at) newest.set(run.reviewerId, run);
  }
  const verdicts = bots.flatMap((b) => {
    const run = b.projectId === projectId ? newest.get(b.id) : undefined;
    return run ? [{ name: b.name, review: run.review }] : [];
  });
  if (!verdicts.length) return null;
  const count = (state: Review["state"]) => verdicts.filter((v) => v.review.state === state).length;
  return { passed: count("passed"), failed: count("failed"), running: count("running") > 0, verdicts };
}

/** Its look: Running while one's reviewing, else red with a failure, green with every one passed, --muted otherwise. */
function stateOf({ running, failed, passed, verdicts }: Tally): "running" | "failed" | "passed" | "none" {
  if (running) return "running";
  if (failed > 0) return "failed";
  return passed === verdicts.length ? "passed" : "none";
}

const SAID: Record<Review["state"], string> = { passed: "passed", failed: "failed", running: "reviewing", none: "gave no verdict", canceled: "canceled" };

/**
 * A task's review bots, once its Main agent's run them (the user's call, Dec 21: "after the ai runs the bots, we should on the
 * board and left sidebar, show the bot icon and N/M passed"): the bots' robot (Bot icon), then how many of them passed of those
 * that ran ("2/3 passed"; in the sidebar, narrower, "2/3"), in --added when all did, --removed when one failed; while one's
 * still reviewing, "Running" instead, no spinner (the user's call, Dec 21: "dont show a spinner for the bots just do bot icon
 * and Running"). Each one's verdict in its tooltip.
 */
export function BotTally({ tally }: { tally: Tally | null }) {
  if (!tally) return null;
  const of = tally.verdicts.length;
  const state = stateOf(tally);
  const tip = (
    <span className="bot-tally-tip">
      {tally.verdicts.map((v) => (
        <span key={v.name}>
          {v.name} {SAID[v.review.state]}
        </span>
      ))}
    </span>
  );
  return (
    <Tip label={tip}>
      <span className="bot-tally" data-state={state} role="img" aria-label={tally.running ? "Review bots: running" : `Review bots: ${tally.passed} of ${of} passed`}>
        <BotIcon color={undefined} size={14} />
        {tally.running ? (
          <span className="label">Running</span>
        ) : (
          <span className="label">
            {tally.passed}/{of}
            <span className="bot-tally-word"> passed</span>
          </span>
        )}
      </span>
    </Tip>
  );
}
