import { z } from "zod";
import type { Review, ReviewRun } from "../shared/types";
import { ghJson } from "./github";
import { repoArgs } from "./openPullRequests";
import { byApp } from "./prBotSite";
import { cut, quiet } from "./prComment";

/**
 * A PR bot's review as a check on the commit it's of, by the bot's name, beside CI's (Andrew's call, Dec 30: "they should be checks"):
 * going as it begins, then how it came out and what it found in a line, a link to its comment. By Void's GitHub App, as its comment is
 * (prComment.ts); else from the user's account, as a commit status, which GitHub lists with the checks: only an app can make a check.
 * One that failed blocks no merge, unless the repository asks for it by name.
 */
type By = NonNullable<ReviewRun["check"]>;

/** GitHub's own limit on a status's words. */
const LONGEST = 140;
const STATE = { running: "pending", passed: "success", failed: "failure", canceled: "error", none: "error" } as const;

function wordsOf(review: Review): string {
  if (review.state === "passed" || review.state === "failed") return review.summary;
  if (review.state === "canceled") return review.by === "you" ? "Canceled by hand" : "Canceled due to a newer commit";
  return review.state === "running" ? "Reviewing" : "No verdict";
}

async function byUser(run: ReviewRun, url: string): Promise<void> {
  const at = repoArgs(url);
  if (!at) return;
  const words = quiet(wordsOf(run.review).replace(/\s+/g, " ").trim());
  const link = run.comment && "url" in run.comment ? run.comment.url : url;
  const status = { state: STATE[run.review.state], context: run.reviewer, target_url: link, description: words.length > LONGEST ? `${cut(words, LONGEST - 1)}…` : words };
  await ghJson(z.object({ state: z.string() }), ["api", "--hostname", at.host, "--method", "POST", `${at.api}/statuses/${run.commit.sha}`, "--input", "-"], { input: JSON.stringify(status) });
}

/** Its check as the review now stands: whose it is. One begun by the app is the app's to end, and one from the user's account, theirs. None, it couldn't be shown. */
export async function showCheck(run: ReviewRun): Promise<By | undefined> {
  if (!run.pr) return undefined;
  try {
    if (run.claimed && run.check !== "you" && (await byApp("pr-bot-check", run.id, z.object({ id: z.number() })))) return "app";
    if (run.check === "app") return "app";
    await byUser(run, run.pr.url);
    return "you";
  } catch (err) {
    // An account that can comment there but not write to it.
    console.error(`Couldn't show ${run.reviewer}'s check:`, err instanceof Error ? err.message : err);
    return undefined;
  }
}
