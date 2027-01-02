import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test, type TestContext } from "node:test";
import { POST } from "../app/api/pr-bot-check/route";

// The real route over an in-memory transport, as pr-bot-comment.test.ts. Nothing reaches GitHub or a database.
const review = "11111111-0000-4000-a000-000000000000";
const user = "22222222-0000-4000-a000-000000000000";
const sha = "a".repeat(40);
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const link = "https://github.com/acme/app/pull/7#issuecomment-31";
const target = { allowed: true, bot_id: "b", repo: "github.com/acme/app", pr_number: 7, status: "running", comment: null, comment_id: null, github_login: "ada", github_id: 42 };
const row = { head_sha: sha, status: "running", summary: null, pr_url: "https://github.com/acme/app/pull/7", comment_url: null, bot: { name: "UI Review" } };

const paths = {
  user: "GET /auth/v1/user", target: "POST /rest/v1/rpc/pr_bot_comment_target", row: "GET /rest/v1/pr_bot_reviews",
  installation: "GET /repos/acme/app/installation", token: "POST /app/installations/5/access_tokens",
  permission: "GET /repos/acme/app/collaborators/ada/permission", list: `GET /repos/acme/app/commits/${sha}/check-runs`,
  create: "POST /repos/acme/app/check-runs", edit: "PATCH /repos/acme/app/check-runs/8",
};
type Call = { route: string; url: URL; body: Record<string, unknown> };

function transport(t: TestContext, routes: Record<string, unknown> = {}) {
  const before = { ...process.env };
  t.after(() => void (process.env = before));
  Object.assign(process.env, { SUPABASE_SERVICE_ROLE_KEY: "service", VOID_GITHUB_APP_ID: "99", VOID_GITHUB_APP_PRIVATE_KEY: pem });
  const answers: Record<string, unknown> = {
    [paths.user]: { id: user }, [paths.target]: [target], [paths.row]: [row],
    [paths.installation]: { id: 5, permissions: { checks: "write", pull_requests: "write" }, suspended_at: null },
    [paths.token]: { token: "installation-token" }, [paths.permission]: { permission: "write", user: { id: 42 } },
    [paths.list]: { check_runs: [] }, [paths.create]: { id: 8 }, [paths.edit]: { id: 8 }, ...routes,
  };
  const calls: Call[] = [];
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.ok(init?.signal, "every request has a time limit");
    const request = new Request(input, init);
    const url = new URL(request.url);
    const text = await request.text();
    const route = `${request.method} ${url.pathname}`;
    calls.push({ route, url, body: text ? JSON.parse(text) : {} });
    const answer = answers[route];
    assert.notEqual(answer, undefined, "unexpected " + route);
    if (typeof answer === "function") return answer(url) as Response;
    return typeof answer === "number" ? Response.json({ message: "secret upstream detail" }, { status: answer }) : Response.json(answer);
  });
  return calls;
}
const ask = (body: unknown = { review }) => POST(new Request("http://local/api/pr-bot-check", { method: "POST", headers: { authorization: "Bearer user-token" }, body: JSON.stringify(body) }));
const wrote = (calls: Call[]) => calls.filter(c => /check-runs/.test(c.route) && !c.route.startsWith("GET"));

test("a review begun is a check on its commit, going, with a token for checks on that repository alone", async t => {
  const calls = transport(t);
  const response = await ask();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id: 8 });
  assert.deepEqual(calls.find(c => c.route === paths.token)!.body, { repositories: ["app"], permissions: { checks: "write", metadata: "read" } });
  const [made, ...more] = wrote(calls);
  assert.equal(more.length, 0);
  assert.equal(made.route, paths.create);
  assert.deepEqual(made.body, { name: "UI Review", external_id: review, details_url: row.pr_url, status: "in_progress", output: { title: "Reviewing", summary: "This PR bot is reviewing the commit." }, head_sha: sha });
});

test("ended, that same check says how it came out, mentioning no one, with a link to its comment", async t => {
  const runs = [{ id: 7, external_id: "another", app: { id: 99 } }, { id: 9, external_id: review, app: { id: 1 } }, { id: 8, external_id: review, app: { id: 99 } }];
  for (const [status, conclusion, title] of [["passed", "success", "All @\u{200B}ada asked"], ["failed", "failure", "All @\u{200B}ada asked"], ["canceled", "cancelled", "Canceled"], ["none", "failure", "No verdict"]]) {
    const said = status === "passed" || status === "failed";
    const calls = transport(t, { [paths.list]: { check_runs: runs }, [paths.row]: [{ ...row, status, summary: said ? "All @ada asked" : null, comment_url: said ? link : null }] });
    assert.equal((await ask()).status, 200);
    const [edit] = wrote(calls);
    assert.equal(edit.route, paths.edit);
    assert.equal(edit.body.status, "completed");
    assert.equal(edit.body.conclusion, conclusion);
    const page = { canceled: "The review was stopped before it ended.", none: "The review ended without a verdict." }[status];
    assert.deepEqual(edit.body.output, { title, summary: page ?? `[Full review](${link})` });
    t.mock.restoreAll();
  }
});

test("one that passed with a warning ends neutral, so it blocks no merge, its title saying it's a warning", async t => {
  const calls = transport(t, { [paths.list]: { check_runs: [{ id: 8, external_id: review, app: { id: 99 } }] }, [paths.row]: [{ ...row, status: "passed", warned: true, summary: "No test covers @ada's rounding", comment_url: link }] });
  assert.equal((await ask()).status, 200);
  const [edit] = wrote(calls);
  assert.equal(edit.route, paths.edit);
  assert.equal(edit.body.status, "completed");
  assert.equal(edit.body.conclusion, "neutral");
  assert.deepEqual(edit.body.output, { title: "Warning: No test covers @\u{200B}ada's rounding", summary: `[Full review](${link})` });
  assert.match(calls.find(c => c.route === paths.row)!.url.searchParams.get("select") ?? "", /\bwarned\b/);
});

test("a database from before warnings: asked again without them, its review as it was kept", async t => {
  const selects: string[] = [];
  const older = (url: URL) => {
    const select = url.searchParams.get("select") ?? "";
    selects.push(select);
    if (/\bwarned\b/.test(select)) return Response.json({ code: "42703", message: "column pr_bot_reviews.warned does not exist" }, { status: 400 });
    return Response.json([{ ...row, status: "passed", summary: "All good", comment_url: link }]);
  };
  const calls = transport(t, { [paths.list]: { check_runs: [{ id: 8, external_id: review, app: { id: 99 } }] }, [paths.row]: older });
  assert.equal((await ask()).status, 200);
  assert.equal(selects.length, 2);
  assert.equal(wrote(calls)[0].body.conclusion, "success");
});

test("a long line is cut, never through a character", async t => {
  const calls = transport(t, { [paths.row]: [{ ...row, status: "failed", summary: "😀".repeat(200) }] });
  await ask();
  const { title } = wrote(calls)[0].body.output as { title: string };
  assert.ok(title.length <= 250 && title.endsWith("…") && title.isWellFormed());
});

test("refused, nothing's put on GitHub, and the desktop shows it from the person's own account", async t => {
  for (const [routes, code] of [
    [{ [paths.target]: [{ ...target, allowed: false }] }, 403],
    [{ [paths.target]: [] }, 404],
    [{ [paths.permission]: { permission: "read", user: { id: 42 } } }, 403],
    [{ [paths.permission]: { permission: "write", user: { id: 43 } } }, 403],
    [{ [paths.installation]: 404 }, 409],
    [{ [paths.installation]: { id: 5, permissions: { pull_requests: "write" }, suspended_at: null } }, 409],
    [{ [paths.list]: 422 }, 404],
    [{ [paths.create]: 403 }, 409],
  ] as const) {
    const calls = transport(t, routes);
    const response = await ask();
    const text = await response.text();
    assert.equal(response.status, code, text);
    assert.ok(!/secret|token|service/.test(text), text);
    assert.equal(wrote(calls).filter(c => c.route !== paths.create).length, 0);
    t.mock.restoreAll();
  }
});
