import { ChangeMessageVisibilityCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent } from "aws-lambda";
import { askForReview, bedrockConverse, credits, type Converse } from "./bedrock";
import { DIFF_BUDGET, trimDiff } from "./diff";
import { readableReviewers } from "./eligibility";
import { installationGitHub, type GitHub } from "./github";
import { env, errorText, log } from "./log";
import { commentBody, pullRequestMessage, systemPrompt } from "./prompt";
import { gitHubAppSecret } from "./secrets";
import { supabaseStore, type Store } from "./supabase";

/**
 * The worker (an SQS-fed Lambda, a message at a time): reviews one run's pull request with its PR reviewer. It reads the pull request
 * and its diff as the app's installation, asks Claude on Bedrock for the reviewer's verdict, saves it with its tokens and credits,
 * then finishes the reviewer's check and, on a fail, comments on the pull request.
 */

/** Deliveries of a run's message before the run is given up on, as errored: the queue's dead-letter queue takes it after these (infra/stack.ts). */
export const MAX_RECEIVES = 3;

/** A run another worker started less than this long ago is its: longer than a worker runs (10 minutes). */
const RUNNING_MS = 11 * 60_000;

// Bound every serialized request, including tool output echoed on the second turn.
const MAX_REQUEST_BYTES = 224 * 1024;
class ReviewSkipped extends Error {}

/** All an errored run's check says, on the pull request for anyone who can see it: why is in the run (its error) and the log. */
export const COULDNT_REVIEW = "Couldn’t review this pull request";

export interface WorkerDeps {
  store: Store;
  github(installationId: number | null, repo: string): Promise<GitHub>;
  converse: Converse;
  modelId: string;
}

const now = () => new Date().toISOString();

/**
 * Reviews the run, this the `receives`th time its message has come. Done already, or being done by another worker, it's left as
 * it is. On an error it's queued again and the error thrown, so SQS sends it again; the last time, it's errored instead (the
 * error kept in the run), and its check finished as neutral, saying only that it couldn't review the pull request. What it
 * posts on GitHub is neutralized there (github.ts), and the run keeps the review as Claude wrote it.
 */
export async function runReview(runId: string, receives: number, deps: WorkerDeps): Promise<void> {
  const run = await deps.store.claimRun(runId, deps.modelId, new Date(Date.now() - RUNNING_MS).toISOString());
  if (!run?.reviewer) return log("run unavailable", { runId });
  const { reviewer } = run;
  let github: GitHub | undefined;
  let checkId = run.check_run_id;
  try {
    const app = await deps.github(run.installation_id, run.repo);
    github = app;
    const pr = await github.pull(run.repo, run.pr_number);
    const moot =
      pr.state !== "open" ? "The pull request was closed before it was reviewed."
      : pr.head.sha !== run.head_sha ? "A newer commit is reviewed instead."
      : !reviewer.enabled ? "The PR reviewer was turned off."
      : null;
    if (moot) throw new ReviewSkipped(moot);
    const matches = await deps.store.reviewersFor(run.repo, pr.user.id);
    const current = matches.filter((match) => match.bot_id === run.bot_id && match.project_id === run.project_id && match.charged_to === run.charged_to);
    if (!(await readableReviewers(current, async () => app, { repo: run.repo, pr: run.pr_number })).length) {
      throw new ReviewSkipped("The PR reviewer no longer has verified access to this repository.");
    }
    if (!checkId) {
      checkId = await github.startCheck(run.repo, reviewer.name, run.head_sha, run.id);
      await deps.store.updateRun(run.id, { check_run_id: checkId });
    }
    let review = run.review_verdict && run.summary && run.comment !== null
      ? { verdict: run.review_verdict, summary: run.summary, comment: run.comment }
      : null;
    if (!review) {
      const diff = trimDiff(await github.diff(run.repo, run.pr_number, DIFF_BUDGET));
      const limited: Converse = async (input) => {
        if (Buffer.byteLength(JSON.stringify(input)) > MAX_REQUEST_BYTES) throw new ReviewSkipped("The review is too large.");
        if (!(await deps.store.reserveCall(run.id))) throw new ReviewSkipped("The review limit was reached or this run is no longer eligible.");
        return deps.converse(input);
      };
      const result = await askForReview(limited, { modelId: deps.modelId, system: systemPrompt(reviewer, run.repo), user: pullRequestMessage(pr, diff) });
      review = result.review;
      await deps.store.updateRun(run.id, {
        review_verdict: review.verdict, summary: review.summary, comment: review.comment,
        input_tokens: result.inputTokens, output_tokens: result.outputTokens, credits: credits(result.inputTokens, result.outputTokens),
      });
    }
    const passed = review.verdict === "pass";
    await github.finishCheck(run.repo, checkId, passed ? "success" : "failure", review.summary, review.comment);
    const commentUrl = passed ? null : await github.comment(run.repo, run.pr_number, commentBody(reviewer.name, review));
    await deps.store.updateRun(run.id, {
      status: passed ? "passed" : "failed",
      comment_url: commentUrl,
      error: null,
      finished_at: now(),
    });
    log("reviewed", { runId, verdict: review.verdict });
  } catch (error) {
    if (error instanceof ReviewSkipped) {
      await deps.store.updateRun(run.id, { status: "skipped", summary: error.message, error: null, finished_at: now() });
      if (github && checkId) await github.finishCheck(run.repo, checkId, "skipped", "Skipped", error.message)
        .catch((err) => log("couldn’t finish the check", { runId, error: errorText(err) }));
      return;
    }
    const said = errorText(error);
    if (Math.max(receives, run.attempt + 1) < MAX_RECEIVES) {
      await deps.store.updateRun(run.id, { status: "queued", attempt: run.attempt + 1, error: said });
      throw error;
    }
    await deps.store.updateRun(run.id, { status: "errored", attempt: run.attempt + 1, error: said, finished_at: now() });
    if (github && checkId) await github.finishCheck(run.repo, checkId, "neutral", COULDNT_REVIEW, COULDNT_REVIEW).catch((err) => log("couldn’t finish the check", { runId, error: errorText(err) }));
    log("errored", { runId, error: said });
  }
}

let sqs: SQSClient | undefined;
let converse: Converse | undefined;

export async function handler(event: SQSEvent): Promise<SQSBatchResponse> {
  const failures: SQSBatchItemFailure[] = [];
  for (const record of event.Records) {
    let runId: unknown;
    try {
      runId = JSON.parse(record.body).runId;
    } catch {}
    if (typeof runId !== "string") {
      log("not a run’s message", { body: record.body.slice(0, 200) });
      continue;
    }
    const receives = Number(record.attributes.ApproximateReceiveCount) || 1;
    try {
      converse ??= bedrockConverse(process.env.BEDROCK_REGION || undefined);
      await runReview(runId, receives, {
        store: supabaseStore(),
        github: async (installationId, repo) => installationGitHub(await gitHubAppSecret(), installationId, repo),
        converse,
        modelId: env("MODEL_ID"),
      });
    } catch (error) {
      log("the run failed: it’ll be tried again", { runId, receives, error: errorText(error) });
      failures.push({ itemIdentifier: record.messageId });
      // Tried again in 30 seconds, then a minute: not once the queue's hour-long visibility timeout is up.
      sqs ??= new SQSClient({});
      await sqs
        .send(new ChangeMessageVisibilityCommand({ QueueUrl: env("QUEUE_URL"), ReceiptHandle: record.receiptHandle, VisibilityTimeout: 30 * 2 ** (receives - 1) }))
        .catch((err) => log("couldn’t bring the retry forward", { runId, error: errorText(err) }));
    }
  }
  return { batchItemFailures: failures };
}
