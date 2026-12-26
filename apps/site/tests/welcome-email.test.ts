import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { GET } from "../app/api/welcome-emails/route";
import { welcomeEmail } from "../lib/server/email-templates";

const claim = "/rest/v1/rpc/claim_welcome_email";
const finish = "/rest/v1/rpc/finish_welcome_email";
const resend = "/emails";
const account = {
  event_id: "446c966f-4c6c-4908-8423-34b5052fcd4d", lease_id: "63ef91a5-7b02-4d54-9a32-e3a35eb9bf86",
  email: "ada@example.test", name: "Ada Lovelace",
};

function run(auth = "Bearer secret") {
  return GET(new Request("https://voideditor.com/api/welcome-emails", { headers: { authorization: auth } }));
}

// Block every network request, including unexpected destinations.
function stub(t: TestContext, steps: Array<Response | Error>) {
  const before = { ...process.env };
  t.after(() => void (process.env = before));
  Object.assign(process.env, { CRON_SECRET: "secret", RESEND_API_KEY: "codes", RESEND_FROM_EMAIL: "test@example.test",
    RESEND_WELCOME_API_KEY: "welcome", SUPABASE_SERVICE_ROLE_KEY: "service", VERCEL_ENV: "production" });
  const calls: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    calls.push(new Request(url, init));
    const reply = steps.shift();
    if (!reply || reply instanceof Error) throw reply;
    return reply;
  });
  return calls;
}

const paths = (calls: Request[]) => calls.map(c => new URL(c.url).pathname);

test("a new account hears from Andrew, in his words, with the welcome email's own key", async t => {
  const calls = stub(t, [Response.json([account]), Response.json({ id: "accepted" }), Response.json(true), Response.json([])]);
  const response = await run();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sent: 1 });
  assert.deepEqual(paths(calls), [claim, resend, finish, claim]);
  assert.equal(calls[1].headers.get("authorization"), "Bearer welcome");
  assert.equal(calls[1].headers.get("idempotency-key"), "void-welcome/" + account.event_id);
  const message = await calls[1].json();
  assert.equal(message.from, "Andrew from Void <andrew@voideditor.co>");
  assert.deepEqual(message.to, [account.email]);
  assert.equal(message.subject, "Where did you find Void?");
  assert.equal(message.text, `Hi Ada,

I'm one of the Void <https://voideditor.com> Devs, and I saw that you recently signed up for the app. I wanted to ask where you found Void, and what you were hoping to get out of it! (was it swarms, or free models, or something else?)

Super helpful to the team, even if it's just a few words :)

Best,
Andrew @ Void`);
  assert.equal(message.html, `<p>Hi Ada,</p>
<p>I'm one of the <a href="https://voideditor.com">Void</a> Devs, and I saw that you recently signed up for the app. I wanted to ask where you found Void, and what you were hoping to get out of it! (was it swarms, or free models, or something else?)</p>
<p>Super helpful to the team, even if it's just a few words :)</p>
<p>Best,<br>Andrew @ Void</p>`);
  assert.deepEqual(await calls[2].json(), { p_event_id: account.event_id, p_lease_id: account.lease_id, p_sent: true });
});

test("greets by first name, and only by something that is one", () => {
  const names: Array<[string | null, string]> = [
    ["Ada Lovelace", "Ada"], ["  grace   hopper ", "Grace"], ["ALAN TURING", "Alan"], ["AJ Smith", "AJ"], ["McKenna", "McKenna"],
    ["jean-luc picard", "Jean-Luc"], ["O'BRIEN", "O'Brien"], ["José García", "José"], ["иван петров", "Иван"], ["李小龙", "李小龙"],
    ["გიორგი", "გიორგი"], [null, "there"], ["", "there"], ["J. Smith", "there"], ["Dr. Smith", "there"], ["xX_Gamer99", "there"],
    ["https://evil.test", "there"], ['<img src="x">', "there"], ["a".repeat(31), "there"],
  ];
  for (const [name, hi] of names) {
    const { subject, text, html } = welcomeEmail(name);
    assert.equal(text.split("\n")[0], `Hi ${hi},`);
    assert.equal(html.split("\n")[0], `<p>Hi ${hi.replace("'", "&#39;")},</p>`);
    assert.equal(subject, "Where did you find Void?");
  }
});

test("claims nothing without its own key, on a preview, or for anyone but the cron job", async t => {
  const calls = stub(t, []);
  assert.equal((await run("")).status, 401);
  process.env.VERCEL_ENV = "preview";
  assert.equal((await run()).status, 503);
  process.env.VERCEL_ENV = "production";
  delete process.env.RESEND_WELCOME_API_KEY;
  assert.equal((await run()).status, 503);
  assert.equal(calls.length, 0);
});

test("a refused send is put off, and the rest wait for the next run", async t => {
  const calls = stub(t, [Response.json([account]), Response.json({ name: "daily_quota_exceeded" }, { status: 429 }), Response.json(true)]);
  const response = await run();
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { sent: 0 });
  assert.deepEqual(paths(calls), [claim, resend, finish]);
  assert.equal((await calls[2].json()).p_sent, false);
});
