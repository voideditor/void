import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConverseCommandOutput } from "@aws-sdk/client-bedrock-runtime";
import type { Converse } from "../src/bedrock";
import { gitHub, type PullRequest } from "../src/github";
import type { Run } from "../src/types";
import { COULDNT_REVIEW, MAX_RECEIVES, runReview, type WorkerDeps } from "../src/worker";
import { bot, fakeGitHub, fakeStore, newRun } from "./fakes";

/** Converse whose every reply calls finish_review with this review. */
const reviewing =
  (input: Record<string, unknown>): Converse =>
  async () =>
    ({
      output: { message: { role: "assistant", content: [{ toolUse: { toolUseId: "t1", name: "finish_review", input: input as never } }] } },
      stopReason: "tool_use",
      usage: { inputTokens: 40_000, outputTokens: 3_000, totalTokens: 43_000 },
      metrics: { latencyMs: 1 },
      $metadata: {},
    }) as ConverseCommandOutput;

const failing: Converse = async () => {
  throw new Error("ThrottlingException: Too many requests");
};

function setUp(run: Partial<Run> = {}, { converse = reviewing({ verdict: "pass", summary: "Tested.", comment: "Good." }), pr = {} as Partial<PullRequest>, enabled = true } = {}) {
  const { store, runs, updates } = fakeStore([{
    bot_id: "bot-red", project_id: "project-1", name: "Tests", color: "red", charged_to: "ada",
    readers: ["ada", "ada"], reader_ids: [4242, 4242],
  }], [bot("bot-red", "red", "Tests", enabled)]);
  runs.push(newRun({ id: "run-1", bot_id: "bot-red", check_run_id: 1001, ...run }));
  const { github, done } = fakeGitHub(pr, { ada: "admin" });
  const deps: WorkerDeps = { store, github: async () => github, converse, modelId: "global.anthropic.claude-sonnet-5-5" };
  return { deps, run: runs[0], updates, done };
}

test("a pass finishes the bot's check as a success, with no comment", async () => {
  const { deps, run, done } = setUp();
  await runReview("run-1", 1, deps);
  assert.deepEqual(done.finished, [{ checkId: 1001, conclusion: "success", title: "Tested.", summary: "Good." }]);
  assert.deepEqual(done.comments, []);
  assert.equal(run.status, "passed");
  assert.deepEqual([run.summary, run.comment, run.comment_url, run.error], ["Tested.", "Good.", null, null]);
  assert.deepEqual([run.model, run.input_tokens, run.output_tokens, run.credits], ["global.anthropic.claude-sonnet-5-5", 40_000, 3_000, 11]);
  assert.ok(run.started_at && run.finished_at);
});

test("a fail finishes the check as a failure, and comments as the bot", async () => {
  const { deps, run, done } = setUp({}, { converse: reviewing({ verdict: "fail", summary: "No test for parse().", comment: "Add `p.test.ts`." }) });
  await runReview("run-1", 1, deps);
  assert.equal(done.finished[0].conclusion, "failure");
  assert.deepEqual(done.comments, ["[red-bot]: No test for parse().\n\nAdd `p.test.ts`."]);
  assert.equal(run.status, "failed");
  assert.equal(run.comment_url, "https://github.com/acme/app/pull/12#issuecomment-1");
});

test("a run with no check yet starts one", async () => {
  const { deps, run, done } = setUp({ check_run_id: null });
  await runReview("run-1", 1, deps);
  assert.deepEqual(done.checks, [{ name: "red-bot · Tests", headSha: "sha-1", runId: "run-1" }]);
  assert.equal(run.check_run_id, 1001);
  assert.equal(done.finished[0].checkId, 1001);
});

test("a run that's done, or that another worker's on, is left as it is", async () => {
  for (const status of ["passed", "failed", "errored", "skipped"] as const) {
    const { deps, updates, done } = setUp({ status });
    await runReview("run-1", 1, deps);
    assert.deepEqual([updates, done.finished], [[], []], status);
  }
  const { deps, updates } = setUp({ status: "running", started_at: new Date(Date.now() - 60_000).toISOString() });
  await runReview("run-1", 1, deps);
  assert.deepEqual(updates, []);
  // one started long ago crashed: it's run again
  const stale = setUp({ status: "running", started_at: new Date(Date.now() - 60 * 60_000).toISOString() });
  await runReview("run-1", 2, stale.deps);
  assert.equal(stale.run.status, "passed");
});

test("a run whose pull request moved on, was closed, or whose bot was turned off is skipped", async () => {
  for (const [why, options] of [
    ["A newer commit", { pr: { head: { ref: "parser", sha: "sha-2" } } }],
    ["closed", { pr: { state: "closed" as const } }],
    ["turned off", { enabled: false }],
  ] as const) {
    const { deps, run, done } = setUp({}, options);
    await runReview("run-1", 1, deps);
    assert.equal(run.status, "skipped");
    assert.match(run.summary ?? "", new RegExp(why));
    assert.equal(done.finished[0].conclusion, "skipped");
    assert.equal(run.input_tokens, null);
  }
});

test("an error queues the run again and is thrown, so SQS sends it again", async () => {
  const { deps, run, done } = setUp({}, { converse: failing });
  await assert.rejects(runReview("run-1", 1, deps), /ThrottlingException/);
  assert.deepEqual([run.status, run.attempt, run.error], ["queued", 1, "ThrottlingException: Too many requests"]);
  assert.deepEqual(done.finished, []);
});

test("an error the last time errors the run, keeping why, and finishes its check as neutral, saying only that it couldn't review", async () => {
  const { deps, run, done } = setUp({ attempt: 2 }, { converse: failing });
  await runReview("run-1", MAX_RECEIVES, deps);
  assert.deepEqual([run.status, run.attempt, run.error], ["errored", 3, "ThrottlingException: Too many requests"]);
  assert.ok(run.finished_at);
  assert.equal(COULDNT_REVIEW, "Couldn’t review this pull request");
  assert.deepEqual(done.finished, [{ checkId: 1001, conclusion: "neutral", title: COULDNT_REVIEW, summary: COULDNT_REVIEW }]);
});

test("what's posted on GitHub mentions no one and gives no command, and the run keeps the review as Claude wrote it", async () => {
  const review = { verdict: "fail", summary: "@ada broke parse()", comment: "Ask @acme/security, then:\n/approve\n  /merge\nSee a/b and mail@example.com." };
  const { deps, run } = setUp({}, { converse: reviewing(review) });
  // GitHub for the check and the comment as the app posts them, over a fake fetch that keeps what it was sent
  const posted: { route: string; body: { body?: string; output?: { title: string; summary: string } } }[] = [];
  const request = (async (url: string, init: RequestInit) => {
    posted.push({ route: `${init.method} ${url.replace("https://api.github.com", "")}`, body: JSON.parse(init.body as string) });
    return new Response(JSON.stringify({ html_url: "https://github.com/acme/app/pull/12#issuecomment-1" }), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const app = gitHub("tok", request);
  const fake = await deps.github(77, "github.com/acme/app");
  deps.github = async () => ({ ...fake, finishCheck: app.finishCheck, comment: app.comment });
  await runReview("run-1", 1, deps);
  const [check, comment] = posted;
  assert.equal(check.route, "PATCH /repos/acme/app/check-runs/1001");
  assert.deepEqual(check.body.output, {
    title: "@\u200Bada broke parse()",
    summary: "Ask @\u200Bacme/security, then:\n\u200B/approve\n  \u200B/merge\nSee a/b and mail@\u200Bexample.com.",
  });
  assert.equal(comment.route, "POST /repos/acme/app/issues/12/comments");
  assert.equal(comment.body.body, "[red-bot]: @\u200Bada broke parse()\n\nAsk @\u200Bacme/security, then:\n\u200B/approve\n  \u200B/merge\nSee a/b and mail@\u200Bexample.com.");
  assert.deepEqual([run.status, run.summary, run.comment], ["failed", review.summary, review.comment]);
});

test("a run that's gone (its bot deleted) is let be", async () => {
  const { deps, updates } = setUp();
  await runReview("run-404", 1, deps);
  assert.deepEqual(updates, []);
});

test("concurrent deliveries spend only one call and finish once", async () => {
  const { deps, done } = setUp();
  let calls = 0;
  deps.store.reserveCall = async () => !!++calls;
  await Promise.all([runReview("run-1", 1, deps), runReview("run-1", 1, deps)]);
  assert.equal(calls, 1);
  assert.equal(done.finished.length, 1);
});

test("a denied reservation skips the check without spending or retrying", async () => {
  const { deps, done, run } = setUp({}, { converse: failing });
  deps.store.reserveCall = async () => false;
  await runReview("run-1", 1, deps);
  assert.equal(run.status, "skipped");
  assert.match(done.finished[0].summary, /review limit/);
  assert.equal(run.attempt, 0);
});

test("every request needs a reservation, including a correction turn", async () => {
  const { deps, done, run } = setUp();
  let calls = 0;
  let reservations = 0;
  deps.store.reserveCall = async () => ++reservations === 1;
  deps.converse = async (input) => {
    calls++;
    return reviewing({ verdict: "maybe" })(input);
  };
  await runReview("run-1", 1, deps);
  assert.equal(run.status, "skipped");
  assert.match(done.finished[0].summary, /review limit/);
  assert.deepEqual([reservations, calls], [2, 1]);
});

test("an unknown budget or revoked access does not reach Bedrock", async () => {
  const { deps, run } = setUp({}, { converse: failing });
  deps.store.reserveCall = async () => { throw new Error("unknown budget"); };
  await assert.rejects(runReview("run-1", 1, deps), /unknown budget/);
  deps.store.botsFor = async () => [];
  await runReview("run-1", 2, deps);
  assert.equal(run.status, "skipped");
  assert.match(run.summary!, /verified access/);
});

test("an oversized request is skipped before any reservation", async () => {
  const { deps, run } = setUp();
  const app = await deps.github(null, run.repo);
  app.diff = async () => "漢".repeat(120_000);
  deps.store.reserveCall = async () => { throw new Error("unexpected reservation"); };
  await runReview("run-1", 1, deps);
  assert.equal(run.status, "skipped");
  assert.match(run.summary!, /too large/);
});

test("a retry after a GitHub failure reuses the stored verdict", async () => {
  const { deps, run, done } = setUp();
  const app = await deps.github(null, run.repo);
  const finish = app.finishCheck;
  app.finishCheck = async () => { throw new Error("GitHub offline"); };
  await assert.rejects(runReview(run.id, 1, deps), /GitHub offline/);
  app.finishCheck = finish;
  deps.converse = failing;
  deps.store.reserveCall = async () => { throw new Error("unexpected reservation"); };
  await runReview(run.id, 2, deps);
  assert.equal(run.status, "passed");
  assert.equal(done.finished[0].title, "Tested.");
});
