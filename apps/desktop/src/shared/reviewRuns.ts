import type { Project, RepoReviewer } from "./types";

/** A PR reviewer's verdict (Thread.review, ReviewRun.review): canceled too, once a newer commit made it stale. */
export type Review = { state: "running" | "none" | "canceled" } | { state: "passed"; summary: string } | { state: "failed"; summary: string; critique?: string };

/** A PR reviewer's review of one commit in a task, one of its chats' (main/prReviews.ts), as its task's Background tab and its bot's Runs list it. */
export interface ReviewRun {
  id: string;
  /** Its reviewer (a RepoReviewer), and its name then. */
  reviewerId: string;
  reviewer: string;
  projectId: string;
  /** The task's worktree. */
  task: string;
  commit: { sha: string; subject: string };
  /** What it was asked to check: its reviewer's instructions as they were when it began (none kept by a run from before runs kept them). */
  instructions?: string;
  /** Its verdict and feedback: reviewing, passed or failed (what it found), none given, or canceled (a newer commit came). */
  review: Review;
  /** When it started (ms since the epoch). */
  at: number;
  /** Its review chat: a thread kept out of the state's (Thread.reviewRun); none's made for one canceled before it started. */
  chat: string;
  /**
   * The app reviewing it (main/instances.ts AppProcess): its main process, and when that started. Another app with the same
   * data folder open leaves it be while that one's open. None on one canceled before it started, or from before runs said.
   */
  app?: { pid: number; since: number };
}

/** The branch a bot would run before work's merged into: its own pick, else its project's Merge into (`defaultBranch`, as it's in use). */
export const reviewerBranch = (bot: Pick<RepoReviewer, "mergeInto">, project: Pick<Project, "mergeInto" | "defaultBranch"> | undefined): string | null =>
  bot.mergeInto ?? project?.defaultBranch ?? project?.mergeInto ?? null;
