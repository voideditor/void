import { SendMessageBatchCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { APIGatewayProxyStructuredResultV2 as Response, LambdaFunctionURLEvent } from "aws-lambda";
import { readableReviewers } from "./eligibility";
import { installationGitHub, type GitHub } from "./github";
import { env, errorText, log } from "./log";
import { normalizeRepo } from "./repo";
import { gitHubAppSecret } from "./secrets";
import { verifySignature } from "./signature";
import { supabaseStore, type Store } from "./supabase";

/**
 * The void-swarm GitHub App's webhook (a Lambda function URL): a pull request opened, reopened, pushed to or made ready gets a
 * run of each of its project's PR reviewers whose people can read the repository, within the limits. Each run's charged to the
 * pull request's author, whose Void account is found by their GitHub account; a run waits on the queue for the worker, and
 * its check shows on the commit in progress meanwhile. It answers at once: the reviews happen in the worker.
 */

/** The pull request actions that get reviews. A draft waits till it's ready for review. */
const ACTIONS = new Set(["opened", "reopened", "synchronize", "ready_for_review"]);

/** What of a pull_request event the webhook reads. */
interface PullRequestEvent {
  action: string;
  installation?: { id: number };
  repository: { html_url: string };
  pull_request: { number: number; title: string; draft?: boolean; user: { id: number }; head: { sha: string } };
}

export interface WebhookDeps {
  webhookSecret(): Promise<string>;
  store: Store;
  github(installationId: number | null, repo: string): Promise<Pick<GitHub, "permission" | "startCheck">>;
  /** Puts the runs on the queue for the worker, a message each. */
  enqueue(runIds: string[]): Promise<void>;
}

const reply = (statusCode: number, body: Record<string, unknown>): Response => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export async function handle(event: LambdaFunctionURLEvent, deps: WebhookDeps): Promise<Response> {
  const body = Buffer.from(event.body ?? "", event.isBase64Encoded ? "base64" : "utf8");
  const header = (name: string) => event.headers?.[name];
  if (!verifySignature(await deps.webhookSecret(), body, header("x-hub-signature-256"))) return reply(401, { error: "That isn’t GitHub’s signature." });
  const kind = header("x-github-event");
  if (kind === "ping") return reply(200, { pong: true });
  if (kind !== "pull_request") return reply(200, { ignored: kind ?? "no event" });
  let payload: PullRequestEvent;
  try {
    payload = JSON.parse(body.toString("utf8"));
  } catch {
    return reply(400, { error: "The body isn’t JSON." });
  }
  const pr = payload.pull_request;
  if (!ACTIONS.has(payload.action)) return reply(200, { ignored: payload.action });
  if (pr.draft) return reply(200, { ignored: "draft" });
  const repo = normalizeRepo(payload.repository.html_url);
  if (!repo) return reply(200, { ignored: "repository" });
  const installationId = payload.installation?.id ?? null;
  const matches = await deps.store.reviewersFor(repo, pr.user.id);
  if (!matches.length) return reply(200, { queued: 0 });
  // GitHub as the app's installation on the repository, got once it's needed.
  let installation: ReturnType<WebhookDeps["github"]> | undefined;
  const github = () => (installation ??= deps.github(installationId, repo));
  // The database admits each run under its queue limits in the insert transaction.
  // Only runs actually admitted can get checks and messages.
  const where = { repo, pr: pr.number };
  const readable = await readableReviewers(matches, github, where);
  if (!readable.length) return reply(200, { queued: 0 });
  await deps.store.addRuns(
    readable.map((reviewer) => ({ bot_id: reviewer.bot_id, project_id: reviewer.project_id, charged_to: reviewer.charged_to, repo, pr_number: pr.number, pr_title: pr.title, head_sha: pr.head.sha, installation_id: installationId })),
  );
  // Its new runs, and any of its reviewers' from an earlier delivery of this event that never reached the queue (GitHub sends a failed
  // one again only when asked to): counted against the limits when they were added.
  const runs = await deps.store.waitingRuns(readable.map((reviewer) => reviewer.bot_id), pr.head.sha);
  // Each reviewer's check on the commit, by its name; the worker starts any that couldn't be started here.
  const unchecked = runs.filter((run) => !run.check_run_id && run.reviewer);
  if (unchecked.length) {
    try {
      const app = await github();
      const started = await Promise.allSettled(
        unchecked.map(async (run) => deps.store.updateRun(run.id, { check_run_id: await app.startCheck(repo, run.reviewer!.name, run.head_sha, run.id) })),
      );
      for (const result of started) if (result.status === "rejected") log("couldn’t start a check", { repo, error: errorText(result.reason) });
    } catch (error) {
      log("couldn’t start checks", { repo, error: errorText(error) });
    }
  }
  if (runs.length) await deps.enqueue(runs.map((run) => run.id));
  log("queued", { repo, pr: pr.number, sha: pr.head.sha, runs: runs.length });
  return reply(200, { queued: runs.length });
}

let sqs: SQSClient | undefined;

/** Up to 10 messages a request, as SQS takes them. */
async function enqueue(runIds: string[]): Promise<void> {
  sqs ??= new SQSClient({});
  for (let i = 0; i < runIds.length; i += 10) {
    const entries = runIds.slice(i, i + 10).map((runId) => ({ Id: runId, MessageBody: JSON.stringify({ runId }) }));
    const sent = await sqs.send(new SendMessageBatchCommand({ QueueUrl: env("QUEUE_URL"), Entries: entries }));
    if (sent.Failed?.length) throw new Error(`SQS didn’t take ${sent.Failed.length} of the runs: ${sent.Failed[0].Message ?? sent.Failed[0].Code}`);
  }
}

export async function handler(event: LambdaFunctionURLEvent): Promise<Response> {
  try {
    return await handle(event, {
      webhookSecret: async () => (await gitHubAppSecret()).webhookSecret,
      store: supabaseStore(),
      github: async (installationId, repo) => installationGitHub(await gitHubAppSecret(), installationId, repo),
      enqueue,
    });
  } catch (error) {
    log("the webhook failed", { error: errorText(error) });
    return reply(500, { error: "The webhook failed: see its log." });
  }
}
