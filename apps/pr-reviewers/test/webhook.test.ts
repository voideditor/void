import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import type { LambdaFunctionURLEvent } from "aws-lambda";
import type { ReviewerMatch } from "../src/types";
import { handle, type WebhookDeps } from "../src/webhook";
import { reviewer, fakeGitHub, fakeStore } from "./fakes";

const SECRET = "webhook secret";

/** A delivery from GitHub: its event, its body and its signature (by `secret`). */
function delivery(kind: string, payload: unknown, { secret = SECRET, base64 = false } = {}): LambdaFunctionURLEvent {
  const body = JSON.stringify(payload);
  return {
    headers: { "x-github-event": kind, "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`, "content-type": "application/json" },
    body: base64 ? Buffer.from(body).toString("base64") : body,
    isBase64Encoded: base64,
  } as unknown as LambdaFunctionURLEvent;
}

const pullRequest = (action = "opened", pr: Record<string, unknown> = {}) => ({
  action,
  installation: { id: 77 },
  repository: { html_url: "https://github.com/Acme/App", full_name: "Acme/App" },
  pull_request: { number: 12, title: "Add a parser", draft: false, user: { id: 4242, login: "ada" }, head: { sha: "sha-1" }, ...pr },
});

const REVIEWERS = [reviewer("tests", "Tests"), reviewer("docs", "Docs")];
// Each made in a project ada made, and last changed by grace.
const MATCHES: ReviewerMatch[] = REVIEWERS.map((r) => ({ bot_id: r.id, project_id: r.project_id, name: r.name, charged_to: "ada-account", readers: ["ada", "grace"], reader_ids: [4242, 4848] }));
/** Who can read acme/app, as GitHub has it. */
const ACCESS = { ada: "admin", grace: "read" };

function setUp(matches = MATCHES, { failChecks = false, access = ACCESS as Record<string, string | Error> } = {}) {
  const { store, runs, updates } = fakeStore(matches, REVIEWERS);
  const { github, done } = fakeGitHub({}, access);
  const asked: { reviewersFor: [string, number][]; github: [number | null, string][]; enqueued: string[][] } = { reviewersFor: [], github: [], enqueued: [] };
  const reviewersFor = store.reviewersFor;
  const deps: WebhookDeps = {
    webhookSecret: async () => SECRET,
    store: { ...store, reviewersFor: async (repo, author) => (asked.reviewersFor.push([repo, author]), reviewersFor(repo, author)) },
    github: async (installationId, repo) => {
      asked.github.push([installationId, repo]);
      return failChecks ? { ...github, startCheck: async () => Promise.reject(new Error("no checks permission")) } : github;
    },
    enqueue: async (ids) => void asked.enqueued.push(ids),
  };
  return { deps, runs, updates, done, asked };
}

const queued = async (deps: WebhookDeps, payload = pullRequest()) => JSON.parse((await handle(delivery("pull_request", payload), deps)).body!);

test("a delivery without GitHub's signature is refused", async () => {
  const { deps, asked } = setUp();
  const response = await handle(delivery("pull_request", pullRequest(), { secret: "someone else's" }), deps);
  assert.equal(response.statusCode, 401);
  const unsigned = { ...delivery("pull_request", pullRequest()), headers: { "x-github-event": "pull_request" } } as unknown as LambdaFunctionURLEvent;
  assert.equal((await handle(unsigned, deps)).statusCode, 401);
  assert.deepEqual(asked.reviewersFor, []);
});

test("a ping is answered, and other events are let be", async () => {
  const { deps, asked } = setUp();
  assert.deepEqual(JSON.parse((await handle(delivery("ping", { zen: "Keep it logically awesome." }), deps)).body!), { pong: true });
  assert.deepEqual(JSON.parse((await handle(delivery("issues", { action: "opened" }), deps)).body!), { ignored: "issues" });
  assert.deepEqual(asked.reviewersFor, []);
});

test("only opened, reopened, pushed-to and ready pull requests are reviewed, and not drafts", async () => {
  const { deps, asked } = setUp();
  for (const action of ["closed", "edited", "labeled", "review_requested"]) {
    assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest(action)), deps)).body!), { ignored: action });
  }
  assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest("opened", { draft: true })), deps)).body!), { ignored: "draft" });
  assert.deepEqual(asked.reviewersFor, []);
  for (const action of ["opened", "reopened", "synchronize", "ready_for_review"]) {
    assert.equal((await handle(delivery("pull_request", pullRequest(action, { head: { sha: `sha-${action}` } })), deps)).statusCode, 200);
  }
  assert.equal(asked.reviewersFor.length, 4);
});

test("an opened pull request gets a run of each reviewer, charged to its author, a check each, and a message each", async () => {
  const { deps, runs, done, asked } = setUp();
  const response = await handle(delivery("pull_request", pullRequest()), deps);
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body!), { queued: 2 });
  assert.deepEqual(asked.reviewersFor, [["github.com/acme/app", 4242]]);
  assert.deepEqual(
    runs.map((run) => [run.bot_id, run.charged_to, run.repo, run.pr_number, run.pr_title, run.head_sha, run.installation_id, run.status]),
    [
      ["tests", "ada-account", "github.com/acme/app", 12, "Add a parser", "sha-1", 77, "queued"],
      ["docs", "ada-account", "github.com/acme/app", 12, "Add a parser", "sha-1", 77, "queued"],
    ],
  );
  assert.deepEqual(asked.github, [[77, "github.com/acme/app"]]);
  assert.deepEqual(
    done.checks.map((check) => check.name),
    ["Tests", "Docs"],
  );
  assert.deepEqual(
    runs.map((run) => run.check_run_id),
    [1001, 1002],
  );
  assert.deepEqual(asked.enqueued, [["run-1", "run-2"]]);
});

test("the same delivery again adds no runs and starts no checks, but queues the runs still waiting", async () => {
  const { deps, runs, done, asked } = setUp();
  await handle(delivery("pull_request", pullRequest()), deps);
  runs[0].status = "running";
  await handle(delivery("pull_request", pullRequest()), deps);
  assert.equal(runs.length, 2);
  assert.equal(done.checks.length, 2);
  assert.deepEqual(asked.enqueued, [["run-1", "run-2"], ["run-2"]]);
});

test("an author with no Void account, or no reviewers for the repository, gets none", async () => {
  const { deps, asked } = setUp([]);
  assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest()), deps)).body!), { queued: 0 });
  assert.deepEqual(asked.enqueued, []);
  assert.deepEqual(asked.github, []);
});

test("runs are queued even when their checks can't be started (the worker starts them)", async () => {
  const { deps, runs, asked } = setUp(MATCHES, { failChecks: true });
  assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest()), deps)).body!), { queued: 2 });
  assert.deepEqual(
    runs.map((run) => run.check_run_id),
    [null, null],
  );
  assert.deepEqual(asked.enqueued, [["run-1", "run-2"]]);
});

test("a body Lambda gives in base64 is read as GitHub signed it", async () => {
  const { deps } = setUp();
  assert.deepEqual(JSON.parse((await handle(delivery("pull_request", pullRequest(), { base64: true }), deps)).body!), { queued: 2 });
});

test("a reviewer whose people can't all read the repository gets no run, no check and no message; the others do", async () => {
  // red's last changed by eve, who can't read acme/app; teal's by someone with no verified GitHub account
  const matches = [{ ...MATCHES[0], readers: ["ada", "eve"] }, { ...MATCHES[1], readers: ["ada", null] }];
  const { deps, runs, done, asked } = setUp(matches, { access: { ...ACCESS, eve: "none" } });
  assert.deepEqual(await queued(deps), { queued: 0 });
  assert.deepEqual([runs, done.checks, asked.enqueued], [[], [], []]);
  // with grace, who can, red runs; teal still doesn't
  const again = setUp([MATCHES[0], matches[1]]);
  assert.deepEqual(await queued(again.deps), { queued: 1 });
  assert.deepEqual(
    again.runs.map((run) => run.bot_id),
    ["tests"],
  );
  assert.deepEqual(
    again.done.checks.map((check) => check.name),
    ["Tests"],
  );
  assert.deepEqual(again.asked.enqueued, [["run-1"]]);
});

test("read, triage, write, maintain or admin reads the repository; none, a login GitHub doesn't know, or an error doesn't", async () => {
  const cases: [string | Error | undefined, number][] = [
    ["read", 2],
    ["triage", 2],
    ["write", 2],
    ["maintain", 2],
    ["admin", 2],
    ["none", 0],
    [undefined, 0],
    [new Error("GitHub: GET /repos/acme/app/collaborators/grace/permission answered 502: Bad Gateway"), 0],
  ];
  for (const [permission, runs] of cases) {
    const { deps, done, asked } = setUp(MATCHES, { access: permission === undefined ? { ada: "admin" } : { ada: "admin", grace: permission } });
    assert.deepEqual(await queued(deps), { queued: runs }, String(permission));
    assert.equal(done.checks.length, runs, String(permission));
    assert.equal(asked.enqueued.length, runs ? 1 : 0, String(permission));
  }
});

test("a reviewer with no readers, or one with no verified GitHub account, gets no run, and GitHub isn't asked", async () => {
  for (const readers of [[], [null, "ada"], ["ada", ""], undefined]) {
    const { deps, runs, done, asked } = setUp([{ ...MATCHES[0], readers: readers as ReviewerMatch["readers"] }]);
    assert.deepEqual(await queued(deps), { queued: 0 }, JSON.stringify(readers));
    assert.deepEqual([runs, done.permissions, asked.github], [[], [], []], JSON.stringify(readers));
  }
});

test("each reader's access is asked about once a delivery, whatever their login's case", async () => {
  const { deps, done } = setUp([{ ...MATCHES[0], readers: ["ada", "Grace"] }, { ...MATCHES[1], readers: ["ADA", "grace"] }]);
  assert.deepEqual(await queued(deps), { queued: 2 });
  assert.deepEqual(done.permissions, ["ada", "Grace"]);
  // and again for the next delivery: it may have changed
  await queued(deps, pullRequest("synchronize", { head: { sha: "sha-2" } }));
  assert.deepEqual(done.permissions, ["ada", "Grace", "ada", "Grace"]);
});

test("only runs admitted by the database get checks and messages", async () => {
  const { deps, runs, done, asked } = setUp();
  const add = deps.store.addRuns;
  deps.store.addRuns = async (batch) => add(batch.slice(0, 1));
  assert.deepEqual(await queued(deps), { queued: 1 });
  assert.deepEqual(done.checks.map((check) => check.name), ["Tests"]);
  assert.deepEqual(asked.enqueued, [[runs[0].id]]);

  // The database admits nothing more. A new head gets no check or message.
  deps.store.addRuns = async () => {};
  assert.deepEqual(await queued(deps, pullRequest("synchronize", { head: { sha: "sha-2" } })), { queued: 0 });
  assert.equal(done.checks.length, 1);
  assert.equal(asked.enqueued.length, 1);

  // A repeated delivery can still enqueue an existing run whose message was lost.
  assert.deepEqual(await queued(deps), { queued: 1 });
  assert.equal(done.checks.length, 1);
  assert.deepEqual(asked.enqueued, [[runs[0].id], [runs[0].id]]);
});
