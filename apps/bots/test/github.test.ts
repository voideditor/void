import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { appAuth, gitHub, GitHubError, installationGitHub, neutralize, pkcs8 } from "../src/github";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

test("the app's key, PKCS#1 as GitHub gives it (or with its line breaks written as \\n), is used as PKCS#8", () => {
  assert.match(privateKey, /^-----BEGIN RSA PRIVATE KEY-----/);
  assert.match(pkcs8(privateKey), /^-----BEGIN PRIVATE KEY-----/);
  assert.equal(pkcs8(privateKey.replace(/\n/g, "\\n")), pkcs8(privateKey));
});

test("the app signs its JWT with the key", async () => {
  const { token } = await appAuth({ appId: "123", privateKey })({ type: "app" });
  const [header, payload, signature] = token.split(".");
  assert.equal(JSON.parse(Buffer.from(payload, "base64url").toString()).iss, "123");
  assert.equal(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")), true);
});

/** fetch answering from these routes ("GET /path"), keeping what it was asked. */
function fakeFetch(routes: Record<string, (body: unknown, accept: string) => Response>) {
  const asked: { route: string; body: unknown; headers: Record<string, string> }[] = [];
  const request = (async (url: string, init: RequestInit) => {
    const route = `${init.method} ${url.replace("https://api.github.com", "")}`;
    const headers = init.headers as Record<string, string>;
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    asked.push({ route, body, headers });
    const answer = routes[route];
    return answer ? answer(body, headers.accept) : new Response("Not Found", { status: 404 });
  }) as typeof fetch;
  return { request, asked };
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

test("a pull request's diff, as GitHub diffs it", async () => {
  const { request, asked } = fakeFetch({ "GET /repos/acme/app/pulls/12": (_, accept) => new Response(accept === "application/vnd.github.diff" ? "diff --git a/x b/x\n" : "{}") });
  assert.equal(await gitHub("tok", request).diff("github.com/acme/app", 12, 1000), "diff --git a/x b/x\n");
  assert.equal(asked[0].headers.authorization, "Bearer tok");
  assert.equal(asked[0].headers["x-github-api-version"], "2022-11-28");
});

test("a diff too big for GitHub is made from the pull request's files, a page at a time, as far as the budget", async () => {
  const page = (n: number) => Array.from({ length: 100 }, (_, i) => ({ filename: `f${n}-${i}.ts`, status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" }));
  const { request, asked } = fakeFetch({
    "GET /repos/acme/app/pulls/12": () => new Response("Sorry, the diff exceeded the maximum number of files (300).", { status: 406 }),
    "GET /repos/acme/app/pulls/12/files?per_page=100&page=1": () => json(page(1)),
    "GET /repos/acme/app/pulls/12/files?per_page=100&page=2": () => json(page(2)),
    "GET /repos/acme/app/pulls/12/files?per_page=100&page=3": () => json(page(3)),
  });
  const diff = await gitHub("tok", request).diff("github.com/acme/app", 12, 2000);
  assert.match(diff, /^diff --git a\/f1-0\.ts b\/f1-0\.ts\n--- a\/f1-0\.ts\n\+\+\+ b\/f1-0\.ts\n@@ -1 \+1 @@\n-a\n\+b\n/);
  // 100 files are over the budget of 2,000 characters: the second page isn't asked for.
  assert.deepEqual(
    asked.map((a) => a.route),
    ["GET /repos/acme/app/pulls/12", "GET /repos/acme/app/pulls/12/files?per_page=100&page=1"],
  );
});

test("checks start in progress and finish with their conclusion; a comment gives its link", async () => {
  const { request, asked } = fakeFetch({
    "POST /repos/acme/app/check-runs": () => json({ id: 555 }, 201),
    "PATCH /repos/acme/app/check-runs/555": () => json({ id: 555 }),
    "POST /repos/acme/app/issues/12/comments": () => json({ html_url: "https://github.com/acme/app/pull/12#issuecomment-1" }, 201),
  });
  const github = gitHub("tok", request);
  assert.equal(await github.startCheck("github.com/acme/app", "red-bot · Tests", "sha-1", "run-1"), 555);
  await github.finishCheck("github.com/acme/app", 555, "failure", "No tests.", "x".repeat(70_000));
  assert.equal(await github.comment("github.com/acme/app", 12, "[red-bot]: No tests."), "https://github.com/acme/app/pull/12#issuecomment-1");
  const [start, finish, comment] = asked;
  assert.deepEqual({ ...(start.body as object), started_at: "…" }, { name: "red-bot · Tests", head_sha: "sha-1", status: "in_progress", started_at: "…", external_id: "run-1" });
  const finished = finish.body as { status: string; conclusion: string; output: { title: string; summary: string } };
  assert.deepEqual([finished.status, finished.conclusion, finished.output.title, finished.output.summary.length], ["completed", "failure", "No tests.", 65_000]);
  assert.deepEqual(comment.body, { body: "[red-bot]: No tests." });
});

test("neutralized, text mentions no one and no line of it is a command, as GitHub shows it the same", () => {
  assert.equal(neutralize("Ask @ada and @acme/security."), "Ask @\u200Bada and @\u200Bacme/security.");
  assert.equal(neutralize("@ada\nmail@example.com, `@Override`"), "@\u200Bada\nmail@\u200Bexample.com, `@\u200BOverride`");
  // a line starting with a /, after any spaces or tabs, whatever its line ends; not a / anywhere else
  assert.equal(neutralize("/approve\n  /lgtm\r\n\t/hold\nnot /this, a/b\n> /quoted"), "\u200B/approve\n  \u200B/lgtm\r\n\t\u200B/hold\nnot /this, a/b\n> /quoted");
  assert.equal(neutralize("Looks good."), "Looks good.");
  // done again, a command isn't marked twice
  assert.equal(neutralize(neutralize("/merge")), "\u200B/merge");
});

test("a check's title and summary, and a comment, are posted neutralized, and still within GitHub's limits", async () => {
  const { request, asked } = fakeFetch({
    "PATCH /repos/acme/app/check-runs/555": () => json({ id: 555 }),
    "POST /repos/acme/app/issues/12/comments": () => json({ html_url: "https://github.com/acme/app/pull/12#issuecomment-2" }, 201),
  });
  const github = gitHub("tok", request);
  await github.finishCheck("github.com/acme/app", 555, "failure", "/retest @ada", "@ada: no tests.\n/approve");
  await github.comment("github.com/acme/app", 12, "[red-bot]: @ada: no tests.\n/approve");
  await github.comment("github.com/acme/app", 12, "@".repeat(65_000));
  const [finish, comment, mentions] = asked.map((a) => a.body as { body?: string; output?: { title: string; summary: string } });
  assert.deepEqual(finish.output, { title: "\u200B/retest @\u200Bada", summary: "@\u200Bada: no tests.\n\u200B/approve" });
  assert.equal(comment.body, "[red-bot]: @\u200Bada: no tests.\n\u200B/approve");
  assert.equal(mentions.body!.length, 65_000);
  assert.ok(mentions.body!.startsWith("@\u200B@\u200B"));
});

test("a person's permission on the repository, as GitHub gives it; a login it doesn't know is a 404", async () => {
  const { request, asked } = fakeFetch({
    "GET /repos/acme/app/collaborators/ada/permission": () => json({ permission: "write", role_name: "maintain", user: { login: "ada", id: 4242 } }),
    "GET /repos/acme/app/collaborators/eve/permission": () => json({ permission: "none", role_name: "none", user: { login: "eve" } }),
  });
  const github = gitHub("tok", request);
  assert.equal(await github.permission("github.com/acme/app", "ada", 4242), "write");
  assert.equal(await github.permission("github.com/acme/app", "ada", 4243), "none");
  assert.equal(await github.permission("github.com/acme/app", "eve", 4242), "none");
  await assert.rejects(github.permission("github.com/acme/app", "no/such user", 4242), (error: unknown) => error instanceof GitHubError && error.status === 404);
  assert.equal(asked[3].route, "GET /repos/acme/app/collaborators/no%2Fsuch%20user/permission");
});

test("an installation's token is for the pull request's repository only", async (t) => {
  const asked: { route: string; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const route = `${init?.method ?? "GET"} ${String(input).replace("https://api.github.com", "")}`;
    asked.push({ route, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (route === "GET /repos/acme/app/installation") return json({ id: 78 });
    const expires = new Date(Date.now() + 3_600_000).toISOString();
    return json({ token: `token-${asked.length}`, expires_at: expires, permissions: { checks: "write" }, repository_selection: "selected", repositories: [{ id: 1, name: "app" }] }, 201);
  });
  const secret = { appId: "123", privateKey, webhookSecret: "secret" };
  await installationGitHub(secret, 77, "github.com/acme/app");
  // with no installation from the webhook, the repository's
  await installationGitHub(secret, null, "github.com/acme/app");
  assert.deepEqual(
    asked.map((a) => [a.route, a.body]),
    [
      ["POST /app/installations/77/access_tokens", { repositories: ["app"] }],
      ["GET /repos/acme/app/installation", undefined],
      ["POST /app/installations/78/access_tokens", { repositories: ["app"] }],
    ],
  );
});

test("GitHub's errors say what was asked, and keep the status", async () => {
  const { request } = fakeFetch({ "GET /repos/acme/app/pulls/12": () => new Response("Bad credentials", { status: 401 }) });
  await assert.rejects(gitHub("tok", request).pull("github.com/acme/app", 12), (error: unknown) => {
    assert.ok(error instanceof GitHubError);
    assert.equal(error.status, 401);
    assert.match(error.message, /GET \/repos\/acme\/app\/pulls\/12 answered 401: Bad credentials/);
    return true;
  });
});
