import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { POST } from "../app/api/download-email/route";

const origin = "https://voideditor.com";
const email = "alex+desktop@example.test";
const network = "192.0.2.1";
const reserve = "/rest/v1/rpc/reserve_download_email";
const resend = "https://api.resend.com/emails";
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function send(body: object = { email }, headers = {}) {
  return POST(new Request(origin + "/api/download-email", {
    method: "POST", body: JSON.stringify(body),
    headers: { "content-type": "application/json", origin, "x-vercel-forwarded-for": network, ...headers },
  }));
}

// Intercept every request, including unexpected destinations. No real mail or database access.
function transport(t: TestContext, failures: Record<string, Response> = {}) {
  const env = { RESEND_API_KEY: "re_test", RESEND_FROM_EMAIL: "downloads@example.test", SUPABASE_SERVICE_ROLE_KEY: "test-service" };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const calls: Request[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    calls.push(request);
    const target = request.url === resend ? resend : new URL(request.url).pathname;
    if (failures[target]) return failures[target].clone();
    if (target === reserve) return new Response(null, { status: 204 });
    if (target === resend) return Response.json({ id: "test-message" });
    throw new Error("Unexpected request");
  });
  return calls;
}

test("reserve pseudonymous quotas before sending a fixed desktop link, with the same key on retry", async t => {
  t.mock.method(Date, "now", () => 1_800_000_000_000);
  const calls = transport(t);
  assert.equal((await send({ email, subject: "INJECTED", html: "INJECTED", to: "INJECTED", url: "https://INJECTED.test" })).status, 200);
  assert.equal((await send()).status, 200);
  assert.deepEqual(calls.map(c => [c.method, c.url === resend ? resend : new URL(c.url).pathname]), [
    ["POST", reserve], ["POST", resend], ["POST", reserve], ["POST", resend],
  ]);
  const quota = await calls[0].json();
  assert.deepEqual(Object.keys(quota).sort(), ["p_network", "p_recipient"]);
  assert.match(quota.p_network, uuid);
  assert.match(quota.p_recipient, uuid);
  assert.notEqual(quota.p_network, quota.p_recipient);
  assert.deepEqual(await calls[2].json(), quota);

  const key = calls[1].headers.get("idempotency-key");
  assert.ok(key && !key.includes(email));
  assert.equal(calls[3].headers.get("idempotency-key"), key);
  assert.equal(calls[1].headers.get("authorization"), "Bearer re_test");
  const message = await calls[1].json();
  assert.deepEqual(message.to, [email]);
  assert.ok(message.from.includes("downloads@example.test"));
  const url = origin + "/";
  assert.deepEqual(message.text.match(/https?:\/\/\S+/g), [url]);
  assert.ok(message.text.split("\n").includes(url));
  assert.match(message.html, /<h1\b[^>]*>Download Void<\/h1>/);
  assert.ok(message.html.includes(`<a href="${url}" style="`));
  const body = "You asked us to send you a reminder email to download Void, so here we are! Whenever you're ready to download Void on your computer, just follow the link below.";
  assert.ok(message.text.includes(body));
  assert.ok(message.html.includes(body.replaceAll("'", "&#39;")));
  assert.match(message.html, />Go to download<\/a>/);
  assert.ok(message.text.includes("Go to download\n" + url));
  assert.doesNotMatch(JSON.stringify(message), /INJECTED/i);
});

test("reject invalid recipients, header injection, foreign origins and invalid bodies before any outbound call", async t => {
  const calls = transport(t);
  for (const bad of ["invalid", "a@b.test,b@c.test", "a@b.test\r\nBcc: b@c.test", [email]]) {
    assert.equal((await send({ email: bad })).status, 400);
  }
  assert.equal((await send({ email }, { origin: "https://elsewhere.test" })).status, 403);
  assert.equal((await send({ email }, { "content-type": "text/plain" })).status, 415);
  assert.equal((await send({ email, padding: "x".repeat(1025) })).status, 413);
  assert.equal(calls.length, 0);
});

test("a quota refusal returns the retry interval without requesting delivery", async t => {
  const calls = transport(t, { [reserve]: Response.json({ code: "PT429", details: "60" }, { status: 429 }) });
  const response = await send();
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "60");
  assert.equal(calls.length, 1);
});

test("the service fails closed when mail is unconfigured or quotas are unavailable", async t => {
  const calls = transport(t, { [reserve]: Response.json({ code: "42501" }, { status: 403 }) });
  assert.equal((await send()).status, 503);
  assert.equal(calls.length, 1);
  delete process.env.RESEND_API_KEY;
  assert.equal((await send()).status, 503);
  assert.equal(calls.length, 1);
});

test("provider errors cannot produce a success or leak private details", async t => {
  const calls = transport(t, { [resend]: Response.json({ message: "Private provider error" }, { status: 401 }) });
  const response = await send();
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /Private provider error/);
  assert.equal(calls.length, 2);
});

test("use the original loopback host and group IPv6 addresses from the same network", async t => {
  const calls = transport(t);
  const local = "http://127.0.0.1:3100";
  for (const ip of ["2001:db8:1234:1::1", "2001:db8:1234:1::2", "2001:db8:1234:2::1"]) {
    const request = new Request("http://localhost:3100/api/download-email", {
      method: "POST",
      headers: { "content-type": "application/json", origin: local, host: "127.0.0.1:3100", "x-vercel-forwarded-for": ip },
      body: JSON.stringify({ email }),
    });
    assert.equal((await POST(request)).status, 200);
  }
  const keys = await Promise.all([0, 2, 4].map(async index => (await calls[index].json()).p_network));
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
});
