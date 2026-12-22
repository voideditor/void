import type { RepoReviewer, Review, ReviewRun } from "../shared/types";
import { BotIcon } from "./ui/BotIcon";

/** How a task's review bots stand: of those that have run on it (`of`, each its newest verdict), how many passed and failed, and whether any's still reviewing. */
export interface Tally {
  passed: number;
  failed: number;
  running: boolean;
  of: number;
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
    return run ? [run.review.state] : [];
  });
  if (!verdicts.length) return null;
  const count = (state: Review["state"]) => verdicts.filter((v) => v === state).length;
  return { passed: count("passed"), failed: count("failed"), running: verdicts.includes("running"), of: verdicts.length };
}

/** Its color: gray while one's reviewing, else red with a failure, green with every one passed, gray otherwise. */
function stateOf({ running, failed, passed, of }: Tally): "running" | "failed" | "passed" | "none" {
  if (running) return "running";
  if (failed > 0) return "failed";
  return passed === of ? "passed" : "none";
}

/**
 * A task's review bots, once its Main agent's run them, on its board row and its sidebar row: the bots' robot alone, no
 * count, words or tooltip (the user's call, Dec 22: "just show literally just the bot icon in red or green or gray ... its
 * just obvious based on context"; "2/3 passed" and Running beside it till then): --removed when one failed, --added when
 * every one passed, --muted while one's still reviewing or one gave no verdict.
 */
export function BotTally({ tally }: { tally: Tally | null }) {
  if (!tally) return null;
  return (
    <span className="bot-tally" data-state={stateOf(tally)} role="img" aria-label={tally.running ? "Review bots: running" : `Review bots: ${tally.passed} of ${tally.of} passed`}>
      <BotIcon color={undefined} size={14} />
    </span>
  );
}
