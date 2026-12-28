import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test, type TestContext } from "node:test";
import { POST } from "../app/api/pr-bot-comment/route";
import { appToken, commentBody, repository, type Target } from "../lib/server/pr-bot-comment";

// Drive the real route, Supabase client and signing over an in-memory transport. Nothing reaches GitHub or a database.
const review = "11111111-0000-4000-a000-000000000000";
const user = "22222222-0000-4000-a000-000000000000";
const bot = "33333333-0000-4000-a000-000000000000";
const marker = `<!-- void-pr-bot:${bot} -->`;
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
// As GitHub gives it (PKCS#1), pasted with its line breaks written as \n.
const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString().replace(/\n/g, "\\n");

const target: Target = {
  allowed: true, bot_id: bot, repo: "github.com/acme/app", pr_number: 7, status: "failed", comment: "It breaks.",
  comment_id: null, github_login: "ada", github_id: 42,
};
const comment = (id: number, extra = {}) => ({
  id, html_url: `https://github.com/acme/app/pull/7#issuecomment-${id}`, body: marker + "\nBefore",
  issue_url: "https://api.github.com/repos/acme/app/issues/7", performed_via_github_app: { id: 99 }, ...extra,
});

const paths = {
  user: "GET /auth/v1/user",
  target: "POST /rest/v1/rpc/pr_bot_comment_target",
  save: "PATCH /rest/v1/pr_bot_reviews",
  installation: "GET /repos/acme/app/installation",
  token: "POST /app/installations/5/access_tokens",
  permission: "GET /repos/acme/app/collaborators/ada/permission",
  pull: "GET /repos/acme/app/pulls/7",
  list: "GET /repos/acme/app/issues/7/comments",
  create: "POST /repos/acme/app/issues/7/comments",
  one: "GET /repos/acme/app/issues/comments/31",
  edit: "PATCH /repos/acme/app/issues/comments/31",
};

type Call = { route: string; url: URL; headers: Headers; body: Record<string, unknown>; redirect: string };
const status = (code: number, headers = {}) => () => Response.json({ message: "secret upstream detail" }, { status: code, headers });

function transport(t: TestContext, routes: Record<string, unknown> = {}) {
  const before = { ...process.env };
  t.after(() => void (process.env = before));
  Object.assign(process.env, { SUPABASE_SERVICE_ROLE_KEY: "service", VOID_GITHUB_APP_ID: "99", VOID_GITHUB_APP_PRIVATE_KEY: pem });
  const answers: Record<string, unknown> = {
    [paths.user]: { id: user },
    [paths.target]: [target],
    [paths.save]: () => new Response(null, { status: 204 }),
    [paths.installation]: { id: 5, permissions: { pull_requests: "write", metadata: "read" }, suspended_at: null },
    [paths.token]: { token: "installation-token" },
    [paths.permission]: { permission: "write", user: { id: 42 } },
    [paths.pull]: { number: 7 },
    [paths.list]: [],
    [paths.create]: comment(31),
    [paths.edit]: comment(31),
    ...routes,
  };
  const calls: Call[] = [];
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    assert.ok(init?.signal, "every request has a time limit");
    const request = new Request(input, init);
    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;
    const text = await request.text();
    const call = { route, url, headers: request.headers, body: text ? JSON.parse(text) : {}, redirect: request.redirect };
    calls.push(call);
    const answer = answers[route];
    assert.notEqual(answer, undefined, "unexpected " + route);
    return typeof answer === "function" ? answer(call) : Response.json(answer);
  });
  return calls;
}

const ask = (body: unknown = { review }, authorization: string | null = "Bearer user-token") => POST(new Request("http://local/api/pr-bot-comment", {
  method: "POST", headers: authorization ? { authorization } : {}, body: JSON.stringify(body),
}));
const routesOf = (calls: Call[]) => calls.map(c => c.route);
const wrote = (calls: Call[]) => calls.filter(c => c.url.hostname === "api.github.com" && c.route !== paths.token && !c.route.startsWith("GET"));

async function refused(response: Response, code: number, name: string) {
  const text = await response.text();
  assert.equal(response.status, code, text);
  assert.equal(JSON.parse(text).code, name);
  assert.equal(typeof JSON.parse(text).error, "string");
  for (const secret of ["secret upstream", "installation-token", "user-token", "service", "PRIVATE KEY"]) assert.ok(!text.includes(secret));
}

test("a review is commented as the app, with a token for that repository alone, and the comment's kept on its row", async t => {
  const calls = transport(t);
  const response = await ask();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { id: 31, url: "https://github.com/acme/app/pull/7#issuecomment-31" });
  assert.deepEqual(routesOf(calls), [paths.user, paths.target, paths.installation, paths.token, paths.permission, paths.pull,
    paths.list, paths.create, paths.save]);
  const [signIn, lookup, installation, token, permission, , , create, save] = calls;
  assert.equal(signIn.headers.get("authorization"), "Bearer user-token");
  assert.deepEqual(lookup.body, { p_review: review, p_user: user });
  assert.equal(lookup.headers.get("apikey"), "service");
  const [head, claims, signature] = installation.headers.get("authorization")!.replace("Bearer ", "").split(".");
  assert.ok(verify("RSA-SHA256", Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, "base64url")));
  assert.deepEqual(token.body, { repositories: ["app"], permissions: { pull_requests: "write", metadata: "read" } });
  assert.equal(permission.headers.get("authorization"), "Bearer installation-token");
  assert.deepEqual(create.body, { body: marker + "\nIt breaks." });
  assert.ok(calls.filter(c => c.url.hostname === "api.github.com").every(c => c.redirect === "manual"));
  assert.equal(save.url.searchParams.get("id"), "eq." + review);
  assert.deepEqual(save.body, { comment_id: 31, comment_url: "https://github.com/acme/app/pull/7#issuecomment-31" });
});

test("the app's token is RS256, dated back a minute and under GitHub's ten", () => {
  const [head, claims] = appToken({ id: "99", key: privateKey }, 1_000_000).split(".").map(part => Buffer.from(part, "base64url").toString());
  assert.deepEqual(JSON.parse(head), { alg: "RS256", typ: "JWT" });
  assert.deepEqual(JSON.parse(claims), { iat: 999_940, exp: 1_000_540, iss: "99" });
});

test("asked again, or for a later commit, it edits the bot's one comment", async t => {
  const calls = transport(t, { [paths.target]: [{ ...target, comment_id: 31 }], [paths.one]: comment(31) });
  for (let i = 0; i < 2; i++) assert.equal((await ask()).status, 200);
  assert.deepEqual(routesOf(wrote(calls)), [paths.edit, paths.edit]);
  assert.ok(!routesOf(calls).includes(paths.list));
});

test("with no row to say so, its comment is found by its marker, past the first page", async t => {
  const others = Array.from({ length: 100 }, (_, i) => comment(1000 + i, { performed_via_github_app: null }));
  const calls = transport(t, { [paths.list]: ({ url }: Call) => Response.json(url.searchParams.get("page") === "1" ? others : [comment(31)]) });
  assert.equal((await ask()).status, 200);
  assert.deepEqual(routesOf(wrote(calls)), [paths.edit]);
});

test("a comment deleted on GitHub is added again", async t => {
  const gone = transport(t, { [paths.target]: [{ ...target, comment_id: 31 }], [paths.one]: status(404) });
  assert.equal((await ask()).status, 200);
  assert.deepEqual(routesOf(wrote(gone)), [paths.create]);
});

test("a comment deleted just before the edit is added again", async t => {
  const calls = transport(t, { [paths.list]: [comment(31)], [paths.edit]: status(404) });
  assert.equal((await ask()).status, 200);
  assert.deepEqual(routesOf(wrote(calls)), [paths.edit, paths.create]);
});

test("a row can't point it at a comment that isn't this bot's on this pull request", async t => {
  const others = {
    "a person's": { performed_via_github_app: null },
    "another app's": { performed_via_github_app: { id: 98 } },
    "another bot's": { body: marker.replace("3333", "4444") + "\nBefore" },
    "one quoting the marker": { body: "> " + marker },
    "one on another pull request": { issue_url: "https://api.github.com/repos/acme/app/issues/17" },
  };
  for (const [whose, extra] of Object.entries(others)) {
    await t.test(whose, async t => {
      const calls = transport(t, { [paths.target]: [{ ...target, comment_id: 31 }], [paths.one]: comment(31, extra), [paths.list]: [comment(31, extra)] });
      assert.equal((await ask()).status, 200);
      assert.deepEqual(routesOf(wrote(calls)), [paths.create]);
    });
  }
});

test("without a session or a review's ID, nothing is asked of GitHub", async t => {
  const calls = transport(t);
  await refused(await ask({ review }, null), 401, "signed_out");
  await refused(await ask({ review }, "Basic x"), 401, "signed_out");
  await refused(await ask({ review: "../x" }), 400, "bad_request");
  await refused(await ask(null), 400, "bad_request");
  assert.deepEqual(calls, []);
});

// Each refusal, and that nothing was written on GitHub for it.
const refusals: Array<[string, Record<string, unknown>, number, string]> = [
  ["a session that's over", { [paths.user]: status(403) }, 401, "signed_out"],
  ["accounts that are down", { [paths.user]: status(500) }, 502, "unavailable"],
  ["a database that's down", { [paths.target]: status(500) }, 502, "unavailable"],
  ["a review that's gone", { [paths.target]: [] }, 404, "not_found"],
  ["someone else's review", { [paths.target]: [{ ...target, allowed: false }] }, 403, "no_access"],
  ["a review still running", { [paths.target]: [{ ...target, status: "running" }] }, 404, "not_found"],
  ["a review with nothing to say", { [paths.target]: [{ ...target, comment: " \n" }] }, 404, "not_found"],
  ["a repository that isn't on GitHub", { [paths.target]: [{ ...target, repo: "gitlab.com/acme/app" }] }, 409, "not_installed"],
  ["no verified GitHub account", { [paths.target]: [{ ...target, github_login: null, github_id: null }] }, 403, "no_access"],
  ["a repository without the app", { [paths.installation]: status(404) }, 409, "not_installed"],
  ["a key GitHub refuses", { [paths.installation]: status(401) }, 409, "not_installed"],
  ["a repository that moved", { [paths.installation]: status(301) }, 409, "not_installed"],
  ["a suspended app", { [paths.installation]: { id: 5, permissions: { pull_requests: "write" }, suspended_at: "2026-12-01" } }, 409, "not_installed"],
  ["an app that can only read", { [paths.installation]: { id: 5, permissions: { pull_requests: "read" } } }, 409, "not_installed"],
  ["no token for the repository", { [paths.token]: status(422) }, 409, "not_installed"],
  ["someone who can only read it", { [paths.permission]: { permission: "read", user: { id: 42 } } }, 403, "no_access"],
  ["someone GitHub doesn't know there", { [paths.permission]: status(404) }, 403, "no_access"],
  ["a login that changed hands", { [paths.permission]: { permission: "admin", user: { id: 43 } } }, 403, "no_access"],
  ["a number that isn't a pull request", { [paths.pull]: status(404) }, 404, "not_found"],
  ["GitHub's limit", { [paths.pull]: status(403, { "x-ratelimit-remaining": "0" }) }, 502, "unavailable"],
  ["GitHub being down", { [paths.permission]: status(503) }, 502, "unavailable"],
  ["GitHub not answering", { [paths.pull]: () => { throw new DOMException("secret upstream", "TimeoutError"); } }, 502, "unavailable"],
  ["comments that can't be read", { [paths.list]: status(404) }, 502, "unavailable"],
];
for (const [what, routes, code, name] of refusals) {
  test(`refuses ${what}`, async t => {
    const calls = transport(t, routes);
    await refused(await ask(), code, name);
    assert.deepEqual(wrote(calls), []);
  });
}

test("not being let comment sends the desktop to the person's own account", async t => {
  transport(t, { [paths.create]: status(403) });
  await refused(await ask(), 409, "not_installed");
});

test("a server without the app's ID or a key that is one asks GitHub nothing", async t => {
  const calls = transport(t);
  for (const [name, value] of [["VOID_GITHUB_APP_ID", ""], ["VOID_GITHUB_APP_PRIVATE_KEY", ""], ["VOID_GITHUB_APP_PRIVATE_KEY", "not a key"]]) {
    const kept = process.env[name];
    process.env[name] = value;
    await refused(await ask(), 409, "not_installed");
    process.env[name] = kept;
  }
  assert.ok(calls.every(c => c.url.hostname !== "api.github.com"));
});

test("admins and maintainers can post too", async t => {
  const access = { permission: "admin", user: { id: 42 } };
  transport(t, { [paths.permission]: () => Response.json(access) });
  assert.equal((await ask()).status, 200);
  access.permission = "maintain";
  assert.equal((await ask()).status, 200);
});

test("a comment that's posted but not saved is still an answer", async t => {
  transport(t, { [paths.save]: status(500) });
  assert.equal((await ask()).status, 200);
});

test("what's posted mentions no one, commands no bot, and fits", () => {
  const said = (text: string) => commentBody(bot, text).slice(marker.length + 1);
  const quiet = "@\u{200B}ada";
  for (const text of ["@ada", "&#64;ada", "&#0064;ada", "&#64ada", "&#x40;ada", "&#X40;ada", "&commat;ada", quiet]) {
    assert.equal(said(text), quiet, text);
  }
  // Other characters.
  for (const text of ["&#640;", "&#x40ada;"]) assert.equal(said(text), text);
  assert.equal(said("Fine\n  /merge now\na/b"), "Fine\n  \u{200B}/merge now\na/b");
  const long = commentBody(bot, "@".repeat(60_000));
  assert.ok(long.length <= 65_000 && long.startsWith(marker));
  assert.ok(commentBody(bot, "a" + "\u{1F600}".repeat(40_000)).isWellFormed());
  assert.ok(commentBody(bot, "\u{1F600}".repeat(40_000)).isWellFormed());
});

test("only a GitHub repository goes in a URL", () => {
  assert.deepEqual(repository("github.com/acme/app.js"), { name: "app.js", path: "/repos/acme/app.js" });
  for (const bad of ["acme/app", "https://github.com/acme/app", "github.com/acme", "github.com/acme/app/pulls", "github.com/acme/..",
    "github.com/../app", "github.com/acme/a?b", "github.com/acme/a#b", "github.com/acme/a%2Fb", "evil.com/github.com/acme", "github.com/acme/app\n"]) {
    assert.equal(repository(bad), null, bad);
  }
});
