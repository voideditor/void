import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { GET } from "../app/api/billing/team-emails/route";
import { teamEmail } from "../lib/server/email-templates";

const claim = "/rest/v1/rpc/claim_team_email";
const finish = "/rest/v1/rpc/finish_team_email";
const resend = "https://api.resend.com/emails";
const event = {
  event_id: "446c966f-4c6c-4908-8423-34b5052fcd4d", lease_id: "63ef91a5-7b02-4d54-9a32-e3a35eb9bf86",
  kind: "trial_ending", team_name: 'Acme & <img src="evil">', email: "owner@example.test",
  trial_ends_at: "2026-12-25T16:00:00+00:00",
};

function run(auth = "Bearer secret") {
  return GET(new Request("https://void-dispatch.com/api/billing/team-emails?email=other@example.test", {
    headers: { authorization: auth },
  }));
}

// Block every network request, including unexpected destinations.
function stub(t: TestContext, steps: Array<Response | Error>) {
  const env = { CRON_SECRET: "secret", RESEND_API_KEY: "resend", RESEND_FROM_EMAIL: "test@example.test",
    SUPABASE_SERVICE_ROLE_KEY: "service", VERCEL_ENV: "production" };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous !== undefined) process.env[name] = previous;
      else delete process.env[name];
    });
  }
  const calls: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(new Request(url, init));
    const reply = steps.shift();
    if (!reply || reply instanceof Error) throw reply;
    return reply;
  });
  return calls;
}

test("reject unauthenticated, unconfigured and preview cron runs before claiming anything", async t => {
  const calls = stub(t, []);
  assert.equal((await run("")).status, 401);
  assert.equal((await run("Bearer wrong!")).status, 401);
  process.env.VERCEL_ENV = "preview";
  assert.equal((await run()).status, 503);
  process.env.VERCEL_ENV = "production";
  delete process.env.RESEND_API_KEY;
  assert.equal((await run()).status, 503);
  delete process.env.CRON_SECRET;
  assert.equal((await run("Bearer undefined")).status, 401);
  assert.equal(calls.length, 0);
});

test("send the claimed trial notice to the owner, then acknowledge that exact lease", async t => {
  const calls = stub(t, [Response.json([event]), Response.json({ id: "accepted" }), Response.json(true), Response.json([])]);
  const response = await run();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sent: 1 });
  assert.deepEqual(calls.map(c => c.url === resend ? c.url : new URL(c.url).pathname), [claim, resend, finish, claim]);
  assert.ok(calls.every(c => c.method === "POST" && c.redirect === "error"));
  assert.equal(calls[0].headers.get("authorization"), "Bearer service");
  assert.deepEqual(await calls[0].json(), {});
  assert.equal(calls[1].headers.get("authorization"), "Bearer resend");
  assert.equal(calls[1].headers.get("apikey"), null);
  assert.equal(calls[1].headers.get("idempotency-key"), "void-team/" + event.event_id);
  const message = await calls[1].json();
  assert.deepEqual(message.to, [event.email]);
  assert.equal(message.from, "Void <test@example.test>");
  assert.match(message.text, /December 25, 2026.*4:00 PM UTC/);
  assert.match(message.html, /Acme &amp; &lt;img/);
  assert.doesNotMatch(message.html, /<img|other@example|\?team=|handoff|Bearer/);
  assert.match(message.html, /href="https:\/\/void-dispatch.com\/billing"/);
  for (const version of [message.text, message.html]) {
    assert.ok(version.includes("UTC. After that, syncing new messages requires an upgrade to the Team plan."));
    assert.ok(version.includes("You won’t be charged automatically, and you can always continue using Void locally without upgrading."));
    assert.doesNotMatch(version, /10 free messages/);
  }
  assert.deepEqual(await calls[2].json(), { p_event_id: event.event_id, p_lease_id: event.lease_id, p_sent: true });
});

test("a paused team can keep working locally or upgrade to continue syncing", () => {
  const paused = teamEmail("sync_paused", "Acme", event.trial_ends_at);
  const body = "Acme has finished its free trial. You can continue working locally for free. Resuming team sync requires an upgrade to the Team plan.";
  assert.ok(paused.text.includes(body));
  assert.ok(paused.html.includes(body));
  assert.doesNotMatch(paused.html, /UTC|ends on|handoff|\?team=/);
});

test("failed, ambiguous and unaccepted sends schedule a retry without leaking provider details", async t => {
  const steps = [new Error("secret"), Response.json({ error: event.email }, { status: 429 }), Response.json({})]
    .flatMap(error => [Response.json([event]), error, Response.json(true)]);
  const calls = stub(t, steps);
  for (let i = 0; i < 3; i++) {
    const response = await run();
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { sent: 0 });
    assert.equal((await calls[i * 3 + 2].json()).p_sent, false);
  }
});

test("a lost acknowledgement retries the same provider key even after lease replacement", async t => {
  const calls = stub(t, [
    Response.json([event]), Response.json({ id: "accepted" }), new Error("ack failed"),
    Response.json([{ ...event, lease_id: "new" }]), Response.json({ id: "accepted" }), Response.json(false),
  ]);
  assert.equal((await run()).status, 502);
  assert.equal((await run()).status, 502);
  assert.equal(calls.length, 6);
  assert.equal(calls[1].headers.get("idempotency-key"), calls[4].headers.get("idempotency-key"));
  assert.deepEqual(await calls[1].json(), await calls[4].json());
  assert.equal((await calls[5].json()).p_lease_id, "new");
});

test("database failures and unknown event types cannot trigger email", async t => {
  const calls = stub(t, [Response.json({}, { status: 403 }), Response.json([{ ...event, kind: "unknown" }]), Response.json([])]);
  assert.equal((await run()).status, 502);
  assert.equal((await run()).status, 502);
  assert.equal((await run()).status, 200);
  assert.ok(calls.every(c => new URL(c.url).pathname === claim));
});
