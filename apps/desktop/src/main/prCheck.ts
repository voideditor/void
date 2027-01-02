import { z } from "zod";
import { COULD_NOT_RUN, gaveVerdict, isError, WARNING } from "../shared/reviewRuns";
import type { Review, ReviewRun } from "../shared/types";
import { ghJson } from "./github";
import { repoArgs } from "./openPullRequests";
import { byApp } from "./prBotSite";
import { cut, quiet } from "./prComment";
import * as reviewRuns from "./reviewRuns";
import * as team from "./teamPrBots";

/**
 * A PR bot's review as a check on the commit it's of, by the bot's name, beside CI's (Andrew's call, Dec 30: "they should be checks"):
 * going as it begins, then how it came out and what it found in a line, a link to its comment. By Void's GitHub App, as its comment is
 * (prComment.ts); else from the user's account, as a commit status, which GitHub lists with the checks: only an app can make a check.
 * One that failed blocks no merge, unless the repository asks for it by name; one that warned never does (the user's call, Dec 31): the
 * app's check ends neutral, a status (which has no neutral) passes, and either way its words start "Warning: " (WARNING).
 *
 * One begun is always ended, or it'd say Reviewing for good, and every agent waiting on it would wait: its run keeps whose it is
 * (ReviewRun.check) till its end's on GitHub, tried again (showEnds) offline, signed out, on another team, or after a quit.
 */

/** GitHub's own limit on a status's words. */
const LONGEST = 140;
const STATE = { running: "pending", passed: "success", warned: "success", failed: "failure", canceled: "error", none: "error" } as const;
const WORDS = { running: "Reviewing", canceled: "Canceled", none: "No verdict" } as const;
function wordsOf(review: Review): string {
  if (review.state === "warned") return `${WARNING}${review.summary}`;
  if (isError(review)) return COULD_NOT_RUN;
  return gaveVerdict(review) ? review.summary : WORDS[review.state];
}

async function byUser(run: ReviewRun, url: string): Promise<void> {
  const at = repoArgs(url);
  if (!at) return;
  const words = quiet(wordsOf(run.review).replace(/\s+/g, " ").trim());
  const link = run.comment && "url" in run.comment ? run.comment.url : url;
  const status = { state: STATE[run.review.state], context: run.reviewer, target_url: link, description: words.length > LONGEST ? `${cut(words, LONGEST - 1)}…` : words };
  await ghJson(z.object({ state: z.string() }), ["api", "--hostname", at.host, "--method", "POST", `${at.api}/statuses/${run.commit.sha}`, "--input", "-"], { input: JSON.stringify(status) });
}

/** Its check as the review now stands: whose it is; null, it couldn't be shown now. One the app began is the app's alone to end. */
async function show(run: ReviewRun): Promise<"app" | "you" | null> {
  if (!run.pr) return null;
  try {
    // The site reads how it came out from the team's row.
    const told = run.claimed && run.check !== "you" && (run.review.state === "running" || (await team.ended(run)));
    if (told && (await byApp("pr-bot-check", run.id, z.object({ id: z.number() })))) return "app";
    if (run.check === "app") return null;
    await byUser(run, run.pr.url);
    return "you";
  } catch (err) {
    // Offline, or an account that can comment there but not write to it.
    console.error(`Couldn't show ${run.reviewer}'s check:`, err instanceof Error ? err.message : err);
    return null;
  }
}

/** Those being begun, so one's ended after it's there, never before; and those being ended. */
const beginning = new Map<string, Promise<void>>();
const ending = new Map<string, Promise<void>>();
/** Those whose review is over but not its comment, which the check links: ended after it (prBotRuns.ts finish). */
export const commenting = new Set<string>();
/** When each that couldn't be ended is tried again, and how often it's been. */
const later = new Map<string, { at: number; tries: number }>();
const DAY_MS = 24 * 60 * 60_000;
/** Tries before one a day old is given up on: opened again days later, the app may not be signed in at its first. */
const LAST_TRIES = 6;
const [FIRST_MS, MOST_MS] = [15_000, 30 * 60_000];
/** Tries for one that never showed as it began either: nothing's left saying Reviewing. */
const UNSEEN_TRIES = 3;

/** As its review begins, which never waits on it. */
export function showBegun(run: ReviewRun): void {
  const shown = show(run)
    .then(async (by) => {
      if (by) await reviewRuns.change(run.id, (r) => ({ ...r, check: by }));
    })
    .catch((err: unknown) => console.error("Couldn't keep whose a check is:", err))
    .finally(() => beginning.delete(run.id));
  beginning.set(run.id, shown);
}

async function end(id: string): Promise<void> {
  await beginning.get(id);
  const run = (await reviewRuns.list()).find((r) => r.id === id);
  if (!run?.check || run.check === "over" || run.review.state === "running") return;
  const tries = (later.get(id)?.tries ?? 0) + 1;
  const over = (await show(run)) !== null || (run.check === "asked" && tries >= UNSEEN_TRIES) || (Date.now() - run.at > DAY_MS && tries >= LAST_TRIES);
  if (!over) return void later.set(id, { at: Date.now() + Math.min(FIRST_MS * 2 ** (tries - 1), MOST_MS), tries });
  later.delete(id);
  await reviewRuns.change(id, (r) => ({ ...r, check: "over" }));
}

/** One ended, once at a time. */
function showEnd(id: string): Promise<void> {
  const now = ending.get(id) ?? end(id).finally(() => ending.delete(id));
  ending.set(id, now);
  return now;
}

/** Each review done whose check doesn't say so yet, shown so, but one tried a moment ago: as each is done, and at each look. Never waited on, but by its bot's deletion (`botId`), which tries its at once: with it goes what ends them. */
export async function showEnds(botId?: string): Promise<void> {
  const due = (await reviewRuns.list()).filter((r) => !commenting.has(r.id) && r.check && r.check !== "over" && r.review.state !== "running" && (botId ? r.reviewerId === botId : (later.get(r.id)?.at ?? 0) <= Date.now()));
  await Promise.all(due.map((r) => showEnd(r.id).catch((err: unknown) => console.error("Couldn't end a check:", err))));
}
