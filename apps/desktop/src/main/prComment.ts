import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { ReviewRun } from "../shared/types";
import { cloudSession } from "./cloud";
import { ghJson } from "./github";
import { APP_WEBSITE } from "./identity";
import { repoArgs } from "./openPullRequests";
import * as team from "./teamPrBots";

/**
 * A PR bot's review as its comment on the pull request, one to a bot there: a later review's replaces what an earlier one said
 * (the user's call, Dec 26: "the goal of these bots is to leave a pr comment and do nothing else"). Posted by Void's GitHub App, through
 * voideditor.com, which has its key (apps/site's /api/pr-bot-comment); where that isn't on the repository, or the bot's this
 * computer's own, from the user's GitHub account.
 */
type Posted = Exclude<ReviewRun["comment"], undefined | { failed: string }>;

const LONGEST = 60_000;
const OUTCOME = { passed: "Passed", failed: "Needs changes" } as const;
/** Nobody's told of what a bot wrote: a zero width space after each @, and nothing it says is a command to another bot. */
/** Cut short, never through a character (a pair of code units): a database takes no half of one. */
const cut = (text: string, most: number) => text.slice(0, most).replace(/[\uD800-\uDBFF]$/, "");
const quiet = (text: string) => text.replaceAll("@", "@\u{200B}").replace(/^\//gm, "\u{200B}/");

/** Its comment, whole: whose it is and how it came out, of which commit, then what it found. */
export function commentBody(run: Pick<ReviewRun, "reviewer" | "review" | "commit">): string | null {
  const { review } = run;
  if (review.state !== "passed" && review.state !== "failed") return null;
  const head = `**${run.reviewer.replace(/[*_`[\]<>\\]/g, "")}** · ${OUTCOME[review.state]} · ${run.commit.sha.slice(0, 7)}`;
  const said = [head, review.summary, ...(review.critique ? [review.critique] : [])].map((part) => quiet(part.trim())).join("\n\n");
  const foot = `\n\n*PR bot in [Void](${APP_WEBSITE})*`;
  return `${cut(said, LONGEST - foot.length)}${foot}`;
}

const Answer = z.object({ url: z.url(), id: z.number() });

// The checks' fake Supabase also stands in for the website. Never send a test session to production.
function endpoint(): string | null {
  if (!process.argv.includes("--mock-ai")) return `${APP_WEBSITE}/api/pr-bot-comment`;
  const fake = process.env.VOID_SUPABASE_URL;
  return fake && /^http:\/\/127\.0\.0\.1:\d+$/.test(fake) ? `${fake}/api/pr-bot-comment` : null;
}

/** By Void's GitHub App; null, it can't there (it isn't on the repository, or this account can't write to it), so it's the user's to post. */
async function byApp(run: ReviewRun): Promise<Posted | null> {
  const [cloud, to] = [cloudSession(), endpoint()];
  const session = (await cloud?.client.auth.getSession())?.data.session;
  if (!to || !cloud || !session || session.user.id !== cloud.me.id) return null;
  // Asked again, it's the same comment: the server knows which review's it is.
  for (let tries = 0; tries < 3; tries++) {
    if (tries > 0) await delay(2000 * tries);
    const reply = await fetch(to, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ review: run.id }),
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null);
    if (reply?.ok) {
      const said = Answer.safeParse(await reply.json().catch(() => null));
      if (said.success) return { ...said.data, as: "app" };
    } else if (reply && reply.status < 500 && reply.status !== 429) return null;
  }
  return null;
}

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
      const posted = await byApp(run);
      if (posted) return posted;
    }
    const before = earlier.flatMap((r) => (r.pr?.url === url && r.comment && "id" in r.comment && r.comment.as === "you" ? [r.comment.id] : [])).at(-1);
    const posted = await byUser(url, body, before);
    if (claimed) await team.said(run.reviewerId, run.id, { comment_url: posted.url }).catch(() => {});
    return posted;
  } catch (err) {
    return { failed: err instanceof Error ? err.message : String(err) };
  }
}
