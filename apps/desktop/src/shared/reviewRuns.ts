/**
 * A PR reviewer's verdict (Thread.review, ReviewRun.review): passed, warned (it passes, but something deserves a person's look before it's
 * merged: the user's call, Dec 31), or failed; canceled too, once a newer commit made it stale, or by you (its Stop); none, and `why`.
 * `error`: it couldn't review at all, as its reply failed (an API key expired, its agent signed out), or it couldn't start; not one the
 * connection, a quit or signing out cut short.
 */
export type Review =
  | { state: "running" }
  | { state: "none"; why?: string; error?: "reply" | "start" }
  | { state: "canceled"; by?: "you" }
  | { state: "passed"; summary: string; critique?: string }
  | { state: "warned"; summary: string; critique?: string }
  | { state: "failed"; summary: string; critique?: string };

/** A verdict it gave, with what it found: passed, warned or failed. */
export type Verdict = Extract<Review, { summary: string }>;
export const gaveVerdict = (review: Review): review is Verdict => review.state === "passed" || review.state === "warned" || review.state === "failed";

/** What a review said in a line: what it found (a warning's, what deserves a look), or why it gave no verdict. */
export function reviewSaid(review: Review): string | null {
  if (review.state === "none") return review.why ?? null;
  return gaveVerdict(review) ? review.summary : null;
}

/** A review that couldn't be done: Error, not No verdict (Andrew's call, Jan 1: "show that there was an error here instead of silently failing"). */
export const isError = (review: Review): boolean => review.state === "none" && review.error !== undefined;

/** What GitHub and the team are told of one: never why, which can say what's private. */
export const COULD_NOT_RUN = "Couldn’t run.";

/**
 * Why a PR bot can't review, by its last reviews to end on this computer, till one works: its last one's reply failed, or its last two never
 * started (one alone can be a push meanwhile, or the connection); `at`, when the one that says so began. Null, nothing's wrong; canceled and cut short ones say nothing either way.
 */
export function botError(runs: readonly ReviewRun[], botId: string): { why: string; error: "reply" | "start"; at: number } | null {
  const told = runs.filter((r) => r.reviewerId === botId && r.by === undefined && (gaveVerdict(r.review) || isError(r.review))).sort((a, b) => (b.ended ?? b.at) - (a.ended ?? a.at));
  const started = (run: ReviewRun | undefined) => !(run?.review.state === "none" && run.review.error === "start");
  // One alone that never started is passed over: what the one before said still stands.
  const run = !started(told[0]) && started(told[1]) ? told[1] : told[0];
  const last = run?.review;
  return run && last?.state === "none" && last.error ? { why: last.why ?? "", error: last.error, at: run.at } : null;
}

/**
 * What a warning's words start with on GitHub, its check's title (by Void's GitHub App, neutral) or its status's (from the user's account,
 * a success: statuses have no neutral), so it reads as one either way, and what reads checks back (checks.ts) knows it from a pass.
 */
export const WARNING = "Warning: ";

/** The pull request a review's of. */
export interface ReviewedPr { number: number; title: string; url: string }

/** A PR bot's review of one commit of a pull request (main/prBotRuns.ts), as its Runs and its session's Background tab list it. */
export interface ReviewRun {
  id: string;
  /** Its reviewer (a RepoReviewer), and its name then. */
  reviewerId: string;
  reviewer: string;
  projectId: string;
  /** The worktree of the session that opened the pull request; none, one a person ran it on that no session here did, or a teammate's. */
  task: string | null;
  /** None on a run from before PR bots reviewed pull requests alone. */
  pr?: ReviewedPr;
  /** Its comment on the pull request, once it's there; or why it couldn't be. */
  comment?: { id: number; url: string; as: "app" | "you" } | { failed: string };
  /** Its check on the commit (main/prCheck.ts): asked for, then whose it is (Void's GitHub App's, or a status of the user's own), till GitHub has how it ended. */
  check?: "asked" | "app" | "you" | "over";
  /** The teammate whose computer ran it: nothing of it is here but this. */
  by?: string;
  commit: { sha: string; subject: string };
  /** Where the pull request's work starts: what the review reads its changes since. */
  from?: string;
  /** What it was asked to check: its reviewer's instructions as they were when it began (none kept by a run from before runs kept them). */
  instructions?: string;
  /** Its verdict and feedback: reviewing, passed, warned or failed (what it found), none given, or canceled (a newer commit came). */
  review: Review;
  /** Only as the app's shown it: one a person stopped, still ending (main/reviewRuns.ts shown), its chat not all saved yet. */
  ending?: true;
  /** When it started (ms since the epoch). */
  at: number;
  /** When it ended; none while it goes, nor on one from before runs kept it. */
  ended?: number;
  /** The team's database has its commit as this computer's (main/teamPrBots.ts claim): how it comes out is told there. */
  claimed?: true;
  /** Its commit was run again since, by hand. */
  again?: true;
  /** Its review chat: a thread kept out of the state's (Thread.reviewRun); none's made for one canceled before it started. */
  chat: string;
  /**
   * The app reviewing it (main/instances.ts AppProcess): its main process, and when that started. Another app with the same
   * data folder open leaves it be while that one's open. None on one canceled before it started, or from before runs said.
   */
  app?: { pid: number; since: number };
}
