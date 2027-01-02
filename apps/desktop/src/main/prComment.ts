import { z } from "zod";
import { gaveVerdict } from "../shared/reviewRuns";
import type { ReviewRun } from "../shared/types";
import { ghJson } from "./github";
import { APP_WEBSITE } from "./identity";
import { repoArgs } from "./openPullRequests";
import { byApp } from "./prBotSite";
import * as team from "./teamPrBots";

/**
 * A PR bot's review as its comment on the pull request, one to a bot there: a later review's replaces what an earlier one said
 * (the user's call, Dec 26: "the goal of these bots is to leave a pr comment and do nothing else"). Posted by Void's GitHub App, through
 * voideditor.com, which has its key (apps/site's /api/pr-bot-comment); where that isn't on the repository, or the bot's this
 * computer's own, from the user's GitHub account.
 */
type Posted = Exclude<ReviewRun["comment"], undefined | { failed: string }>;

const LONGEST = 60_000;
/** How it came out, as its comment's head says it: a warning's, Warning (the user's call, Dec 31). */
const OUTCOME = { passed: "Passed", warned: "Warning", failed: "Failed" } as const;
/** Cut short, never through a character (a pair of code units): a database takes no half of one. */
export const cut = (text: string, most: number) => text.slice(0, most).replace(/[\uD800-\uDBFF]$/, "");
/** Nobody's told of what a bot wrote: a zero width space after each @, and nothing it says is a command to another bot. */
export const quiet = (text: string) => text.replaceAll("@", "@\u{200B}").replace(/^\//gm, "\u{200B}/");

/** Its comment, whole: whose it is and how it came out, of which commit, then what it found. */
export function commentBody(run: Pick<ReviewRun, "reviewer" | "review" | "commit">): string | null {
  const { review } = run;
  if (!gaveVerdict(review)) return null;
  const head = `**${run.reviewer.replace(/[*_`[\]<>\\]/g, "")}** · ${OUTCOME[review.state]} · ${run.commit.sha.slice(0, 7)}`;
  const said = [head, review.summary, ...(review.critique ? [review.critique] : [])].map((part) => quiet(part.trim())).join("\n\n");
  const foot = `\n\n*PR bot in [Void](${APP_WEBSITE})*`;
  return `${cut(said, LONGEST - foot.length)}${foot}`;
}

const Answer = z.object({ url: z.url(), id: z.number() });
const Comment = z.object({ id: z.number(), html_url: z.url() });

/** From the user's own account: over the bot's earlier one there from it (`before`), or a new one. */
async function byUser(url: string, body: string, before: number | undefined): Promise<Posted> {
  const at = repoArgs(url);
  const number = /\/pull\/(\d+)/.exec(url)?.[1];
  if (!at || !number) throw new Error("That isn’t a pull request’s URL.");
  const send = (method: string, where: string) => ghJson(Comment, ["api", "--hostname", at.host, "--method", method, `${at.api}/${where}`, "--input", "-"], { input: JSON.stringify({ body }) });
  const edited = before === undefined ? null : await send("PATCH", `issues/comments/${before}`).catch(() => null);
  const { id, html_url } = edited ?? (await send("POST", `issues/${number}/comments`));
  return { id, url: html_url, as: "you" };
}

/** A review's comment put on its pull request; null, it has none to make. `earlier`, the bot's reviews before it. */
export async function comment(run: ReviewRun, claimed: boolean, earlier: readonly ReviewRun[]): Promise<ReviewRun["comment"] | null> {
  const body = commentBody(run);
  if (!body || !run.pr) return null;
  const { url } = run.pr;
  const { review } = run;
  try {
    if (claimed) {
      await team.said(run.reviewerId, run.id, { status: review.state, summary: "summary" in review ? cut(review.summary, 4000) : null, comment: body, finished_at: new Date().toISOString() });
      const posted = await byApp("pr-bot-comment", run.id, Answer);
      if (posted) return { ...posted, as: "app" };
    }
    const before = earlier.flatMap((r) => (r.pr?.url === url && r.comment && "id" in r.comment && r.comment.as === "you" ? [r.comment.id] : [])).at(-1);
    const posted = await byUser(url, body, before);
    if (claimed) await team.said(run.reviewerId, run.id, { comment_url: posted.url }).catch(() => {});
    return posted;
  } catch (err) {
    return { failed: err instanceof Error ? err.message : String(err) };
  }
}
