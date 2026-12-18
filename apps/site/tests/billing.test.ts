import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import Stripe from "stripe";
import { POST as billing } from "../app/api/billing/route";
import { POST as webhook } from "../app/api/billing/webhook/route";
import { GET as reconcile } from "../app/api/billing/reconcile/route";
import type { Ledger } from "../lib/server/billing-store";
import { billableSeats, monthlyTeamPrice } from "../lib/team-price";

// Drive the real auth, PostgREST, Stripe SDK, and signed webhook code with an in-memory HTTP transport.
// No Stripe account, live credentials, or running Supabase project are needed.
const org = "11111111-0000-4000-a000-000000000000";
const payer = "22222222-0000-4000-a000-000000000000";
const member = "33333333-0000-4000-a000-000000000000";
const attempt = "abcdef12-0000-4000-a000-000000000000";
const billingSite = "https://billing.example.test";
const metadata = { void_org: org, void_payer: payer, void_attempt: attempt };
const price = {
  object: "price", id: "price_team", active: true, currency: "usd", billing_scheme: "per_unit",
  unit_amount: 2000, unit_amount_decimal: "2000", recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
};
const base: Ledger = {
  org_id: org, payer_id: payer, attempt_id: attempt, started_at: new Date().toISOString(),
  session_id: "cs_1", customer_id: null, subscription_id: null, status: "checkout", revision: 0,
  seats: 2, quantity: 1, observed_quantity: 0, pending_member: null, operation_id: "op1",
};
const paid = { ...base, status: "active" as const, subscription_id: "sub_1", customer_id: "cus_1", observed_quantity: 1 };
const session = {
  object: "checkout.session", id: "cs_1", metadata, client_reference_id: attempt, mode: "subscription",
  customer: "cus_1", subscription: "sub_1", status: "complete", payment_status: "paid",
};
function subscription(quantity = 1, status = "active") {
  return {
    object: "subscription", id: "sub_1", customer: "cus_1", metadata, status,
    items: { data: [{ object: "subscription_item", id: "si_1", price, quantity }] },
    latest_invoice: { object: "invoice", id: "in_1", status: "paid" },
  };
}
function command(action: string, extra = {}) {
  return billing(new Request("http://local/api/billing", {
    method: "POST", headers: { authorization: "Bearer user-token" },
    body: JSON.stringify({ action, teamId: org, ...extra }),
  }));
}
function browser(body: object, cookie = "", headers = {}) {
  return billing(new Request(billingSite + "/api/billing", {
    method: "POST", headers: { origin: billingSite, "content-type": "application/json", cookie, ...headers },
    body: JSON.stringify(body),
  }));
}
function event(type = "checkout.session.completed", object: object = session, badSignature = false) {
  const payload = JSON.stringify({ object: "event", id: "evt_1", type, data: { object } });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: "test-hook" });
  return webhook(new Request("http://local/api/billing/webhook", {
    method: "POST", headers: { "stripe-signature": signature }, body: badSignature ? payload + " " : payload,
  }));
}

type Call = { path: string; method: string; headers: Headers; params: URLSearchParams; args: Record<string, unknown> };
function transport(t: import("node:test").TestContext, routes: Record<string, unknown>) {
  Object.assign(process.env, {
    BILLING_ORIGIN: billingSite,
    SUPABASE_SERVICE_ROLE_KEY: "test-service", STRIPE_SECRET_KEY: "test-stripe", STRIPE_WEBHOOK_SECRET: "test-hook",
    CRON_SECRET: "test-cron", STRIPE_TEAM_PRICE_ID: price.id, STRIPE_PORTAL_CONFIGURATION_ID: "bpc_void",
  });
  const calls: Call[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname.replace(/^\/rest\/v1\/rpc\//, "");
    const method = request.method;
    const text = await request.text();
    const args = text.startsWith("{") ? JSON.parse(text) : {};
    calls.push({ method, path, headers: request.headers, args, params: new URLSearchParams(text) });
    if (path === "/auth/v1/user") return Response.json({ id: payer });
    if (path === "billing_apply") return Response.json(true);
    const result = routes[method + " " + path] ?? routes[path];
    if (result === undefined) return Response.json({ message: "Unexpected call to " + path }, { status: 400 });
    return result instanceof Response ? result : Response.json(result);
  });
  return calls;
}

test("unsigned, altered and unauthorized requests do not reach Stripe or the database", async t => {
  const calls = transport(t, {});
  assert.equal((await billing(new Request("http://local"))).status, 401);
  assert.equal((await webhook(new Request("http://local"))).status, 400);
  assert.equal((await event(undefined, session, true)).status, 400);
  assert.equal((await reconcile(new Request("http://local"))).status, 401);
  assert.deepEqual(calls, []);
});

const ticket = { org_id: org, payer_id: payer };
const offer = { id: org, name: "Design", seats: 2, status: "free" };
const cookieName = "__Secure-void-billing-" + org;
const cookie = cookieName + "=" + "s".repeat(43);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

test("only the authenticated owner can issue a billing link, with its code in the fragment", async t => {
  const routes = { billing_issue_link: Response.json({ code: "42501" }, { status: 403 }) };
  const calls = transport(t, routes);
  const denied = await command("handoff");
  assert.equal(denied.status, 403);
  assert.equal("url" in await denied.json(), false);
  routes.billing_issue_link = new Response(null, { status: 204 });
  const issued = await command("handoff", { payer: member });
  assert.equal(issued.status, 200);
  assert.equal(issued.headers.get("cache-control"), "no-store");
  const { url } = await issued.json();
  const code = new URL(url).hash.slice("#handoff=".length);
  assert.match(code, /^[\w-]{43}$/);
  assert.equal(url, billingSite + "/billing#handoff=" + code);
  assert.deepEqual(calls.map(c => c.path), ["/auth/v1/user", "billing_issue_link", "/auth/v1/user", "billing_issue_link"]);
  assert.deepEqual(calls.at(-1)!.args, { p_user: payer, p_org: org, p_digest: digest(code) });
});

test("redeeming a link and refreshing shows only the selected team’s offer without extending access", async t => {
  const code = "a".repeat(43);
  const teams = [
    { ...offer, id: member, name: "Unrelated" },
    { ...offer, requests: [{ userId: member, name: "Private request" }] },
  ];
  const calls = transport(t, { billing_link: ticket, billing_teams: teams });
  const response = await browser({ action: "redeem", code });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { teams: [offer] });
  const [pair, ...flags] = response.headers.get("set-cookie")!.split("; ");
  const [name, value] = pair.split("=");
  assert.equal(name, cookieName);
  assert.match(value, /^[\w-]{43}$/);
  assert.notEqual(value, code);
  assert.deepEqual(flags.sort(), ["HttpOnly", "Max-Age=600", "Path=/api/billing", "SameSite=Strict", "Secure"]);
  assert.deepEqual(calls[0].args, { p_digest: digest(code), p_exchange_for: digest(value) });
  assert.deepEqual(calls[1].args, { p_user: payer });

  teams[1].status = "checkout";
  const refresh = await browser({ action: "list", teamId: org }, "other=first; " + pair);
  assert.equal(refresh.status, 200);
  assert.equal(refresh.headers.get("set-cookie"), null);
  assert.deepEqual(await refresh.json(), { teams: [{ ...offer, status: "checkout" }] });
  assert.deepEqual(calls[2].args, { p_digest: digest(value) });
  assert.deepEqual(calls.map(c => c.path), ["billing_link", "billing_teams", "billing_link", "billing_teams"]);

  teams[1].status = "active";
  const changed = await browser({ action: "list", teamId: org }, pair);
  assert.equal(changed.status, 409);
  assert.equal("teams" in await changed.json(), false);
});

test("trial and post-trial offers come only from this team’s server state and never start a payment", async t => {
  const trialEndsAt = "2026-12-24T18:30:00.000Z";
  const unrelated = { ...offer, id: member, trialEndsAt: null, freeMessagesLeft: 9 };
  const routes: Record<string, unknown> = { billing_link: ticket };
  const calls = transport(t, routes);
  for (const state of [
    { trialEndsAt, freeMessagesLeft: null },
    { trialEndsAt: null, freeMessagesLeft: 4 },
    { trialEndsAt: null, freeMessagesLeft: 0 },
  ]) {
    const selected = { ...offer, ...state };
    routes.billing_teams = [unrelated, { ...selected, requests: [{ name: "Private", userId: member }] }];
    const response = await browser({ action: "list", teamId: org, trialEndsAt: "2099-01-01", freeMessagesLeft: 10 }, cookie);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { teams: [selected] });
    const desktop = await command("list", { trialEndsAt: "2099-01-01" });
    assert.deepEqual((await desktop.json()).teams, routes.billing_teams);
  }
  assert(calls.every(c => ["/auth/v1/user", "billing_link", "billing_teams"].includes(c.path)));
  assert(calls.filter(c => c.path === "billing_teams").every(c => Object.keys(c.args).length === 1 && c.args.p_user === payer));
});

test("a billing cookie can start checkout only for the ticket’s team and payer", async t => {
  const calls = transport(t, {
    billing_link: ticket, billing_checkout: base, "/v1/prices/price_team": price,
    "/v1/checkout/sessions/cs_1": { ...session, status: "open", url: "https://checkout.stripe.com/test" },
  });
  const body = { action: "checkout", teamId: member, payer: member };
  assert.equal((await browser(body, cookie)).status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await browser(body, cookie.replace(org, member))).status, 401);
  assert.deepEqual(calls.map(c => c.path), ["billing_link"]);
  const response = await browser({ ...body, teamId: org }, cookie);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url: "https://checkout.stripe.com/test" });
  assert.deepEqual(calls.find(c => c.path === "billing_checkout")!.args, { p_org: org, p_user: payer });
});

test("replayed links and expired cookies cannot disclose teams or reach Stripe", async t => {
  const calls = transport(t, { billing_link: null });
  for (const body of [{ action: "redeem", code: "a".repeat(43) }, { action: "list", teamId: org }, { action: "checkout", teamId: org }]) {
    const response = await browser(body, cookie);
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("set-cookie"), null);
  }
  assert.deepEqual(calls.map(c => c.path), ["billing_link", "billing_link", "billing_link"]);
});

test("billing cookies reject other origins, non-JSON requests and privileged actions before any calls", async t => {
  const calls = transport(t, {});
  for (const action of ["redeem", "list", "checkout"]) {
    const body = { action, code: "a".repeat(43), teamId: org };
    assert.equal((await browser(body, cookie, { origin: "https://other.example.test" })).status, 403);
    assert.equal((await browser(body, cookie, { "content-type": "text/plain" })).status, 403);
  }
  for (const action of ["portal", "handoff", "approve", "decline", "unexpected"]) {
    assert.equal((await browser({ action, teamId: org, userId: member, seats: 2 }, cookie)).status, 401);
  }
  assert.equal((await browser({ action: "redeem", code: "invalid" })).status, 401);
  assert.equal((await browser({ action: "list", teamId: org }, cookie, { authorization: "invalid" })).status, 401);
  assert.deepEqual(calls, []);
});

test("the first seat is free on each team", () => {
  assert.deepEqual([1, 2, 3, 4, 100].map(billableSeats), [0, 1, 2, 3, 99]);
  assert.deepEqual([1, 2, 3, 4, 100].map(monthlyTeamPrice), [0, 20, 40, 60, 1980]);
  assert.equal(monthlyTeamPrice(3) + monthlyTeamPrice(3), 80);
});

test("checkout derives payer, quantity, and idempotency key from the server", async t => {
  const calls = transport(t, {
    billing_checkout: { ...base, session_id: null, seats: 3, quantity: 2 },
    "/v1/prices/price_team": price,
    "/v1/checkout/sessions": { ...session, url: "https://checkout.stripe.com/test", status: "open" },
  });
  const response = await command("checkout", { seats: 1, payer: member, price: "price_other" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { url: "https://checkout.stripe.com/test" });
  assert.equal(calls[0].headers.get("authorization"), "Bearer user-token");
  assert.deepEqual(calls.find(c => c.path === "billing_checkout")!.args, { p_org: org, p_user: payer });
  const create = calls.find(c => c.path === "/v1/checkout/sessions")!;
  assert.equal(create.headers.get("idempotency-key"), "checkout:" + attempt);
  assert.equal(create.params.get("line_items[0][quantity]"), "2");
  assert.equal(create.params.get("line_items[0][price]"), "price_team");
  assert.equal(create.params.get("subscription_data[metadata][void_payer]"), payer);
  assert.equal(create.params.get("payment_method_types"), null);
  assert.equal(calls.at(-1)!.args.p_status, "checkout");
});

test("a solo team cannot buy a seat, even with a forged checkout quantity", async t => {
  const calls = transport(t, {
    "/v1/prices/price_team": price,
    billing_checkout: Response.json({ code: "PT409", message: "Your first seat is free." }, { status: 409 }),
  });
  assert.equal((await command("checkout", { seats: 3, quantity: 2 })).status, 409);
  assert(!calls.some(c => c.path.startsWith("/v1/checkout")));
});

test("an open checkout at the previous price expires before a new link is offered", async t => {
  const old = { ...base, seats: 3, quantity: 3 };
  let attempts = 0;
  const calls = transport(t, {
    "/v1/prices/price_team": price, billing_read: old,
    get billing_checkout() {
      return ++attempts === 1 ? old : { ...old, attempt_id: member, quantity: 2, session_id: null };
    },
    "/v1/checkout/sessions/cs_1": { ...session, status: "open", url: "https://checkout.stripe.com/old" },
    "/v1/checkout/sessions/cs_1/expire": { ...session, status: "expired" },
    "/v1/checkout/sessions": { ...session, status: "open", metadata: { ...metadata, void_attempt: member }, url: "https://checkout.stripe.com/new" },
  });
  const response = await command("checkout");
  assert.deepEqual(await response.json(), { url: "https://checkout.stripe.com/new" });
  assert(calls.some(c => c.method === "POST" && c.path.endsWith("/expire")));
  assert.deepEqual(calls.filter(c => c.path === "billing_apply").map(c => c.args.p_status), ["ended", "checkout"]);
  assert.equal(calls.find(c => c.path === "/v1/checkout/sessions")!.params.get("line_items[0][quantity]"), "2");
});

test("repeat checkout retrieves the same saved session", async t => {
  const calls = transport(t, {
    billing_checkout: base, "/v1/prices/price_team": price,
    "/v1/checkout/sessions/cs_1": { ...session, status: "open", url: "https://checkout.stripe.com/test" },
  });
  assert.equal((await command("checkout")).status, 200);
  assert.equal(calls.some(c => c.path === "/v1/checkout/sessions"), false);
});

test("portal uses the stored Stripe customer and blocks nonowners", async t => {
  const routes: Record<string, unknown> = {
    billing_read: Response.json({ code: "42501" }, { status: 403 }),
    "/v1/billing_portal/configurations/bpc_void": {
      id: "bpc_void", active: true, features: {
        subscription_update: { enabled: false }, invoice_history: { enabled: true }, payment_method_update: { enabled: true },
        subscription_cancel: { enabled: true, mode: "at_period_end" },
      },
    },
    "/v1/billing_portal/sessions": { url: "https://billing.stripe.com/test" },
  };
  const calls = transport(t, routes);
  assert.equal((await command("portal")).status, 403);
  routes.billing_read = paid;
  assert.equal((await command("portal", { customer: "cus_other" })).status, 200);
  assert.equal(calls.at(-1)!.params.get("customer"), "cus_1");
  assert.equal(calls.at(-1)!.params.get("configuration"), "bpc_void");
});

for (const [label, checkout, sub, status] of [
  ["paid", session, subscription(), "active"],
  ["delayed payment", { ...session, payment_status: "unpaid" }, subscription(), "attention"],
  ["failed renewal", session, subscription(1, "past_due"), "attention"],
  ["expired checkout", { ...session, status: "expired" }, subscription(), "ended"],
  ["late success after cancellation", session, subscription(1, "canceled"), "ended"],
] as const) {
  test("signed webhook reconciles " + label, async t => {
    const calls = transport(t, { billing_read: base, "/v1/checkout/sessions/cs_1": checkout, "/v1/subscriptions/sub_1": sub });
    assert.equal((await event()).status, 200);
    assert.equal(calls.at(-1)!.path, "billing_apply");
    assert.equal(calls.at(-1)!.args.p_status, status);
    assert.equal(calls.at(-1)!.args.p_revision, 0);
  });
}

test("events for a previous attempt cannot overwrite the current subscription", async t => {
  const calls = transport(t, { billing_read: { ...paid, attempt_id: member } });
  assert.equal((await event("invoice.paid", { parent: { subscription_details: { metadata } } })).status, 200);
  assert.deepEqual(calls.map(c => c.path), ["billing_read"]);
});

test("only a payer-approved member can trigger the prorated two-to-three increase", async t => {
  const pending = { ...paid, pending_member: member, quantity: 2 };
  const routes = {
    billing_request: pending, billing_read: { ...pending },
    "GET /v1/subscriptions/sub_1": subscription(), "POST /v1/subscriptions/sub_1": subscription(2),
  };
  const calls = transport(t, routes);
  // On the second read, simulate the membership committed by billing_apply.
  let reads = 0;
  Object.defineProperty(routes, "billing_read", { get: () => reads++ ? { ...paid, seats: 3, quantity: 2 } : pending });
  assert.equal((await command("approve", { userId: member, seats: 2 })).status, 200);
  const change = calls.find(c => c.method === "POST" && c.path.includes("subscriptions"))!;
  assert.equal(change.params.get("items[0][quantity]"), "2");
  assert.equal(change.params.get("proration_behavior"), "create_prorations");
  assert.equal(change.headers.get("idempotency-key"), "seats:op1");
  assert.equal(calls.find(c => c.path === "billing_apply")!.args.p_quantity, 2);
});

for (const [reason, seats, previous, expected] of [
  ["migration from full-price billing", 3, 3, 2],
  ["last teammate leaves", 1, 1, 0],
  ["solo subscription stays free", 1, 0, 0],
] as const) {
  test("subscription reconciliation: " + reason, async t => {
    const calls = transport(t, {
      billing_read: { ...paid, seats, observed_quantity: previous, quantity: expected },
      "GET /v1/subscriptions/sub_1": subscription(previous),
      "POST /v1/subscriptions/sub_1": subscription(expected),
    });
    assert.equal((await event("customer.subscription.updated", subscription(previous))).status, 200);
    const updates = calls.filter(c => c.method === "POST" && c.path.includes("subscriptions"));
    assert.equal(updates.length, previous === expected ? 0 : 1);
    if (updates.length) assert.equal(updates[0].params.get("items[0][quantity]"), String(expected));
    assert.equal(calls.at(-1)!.args.p_status, "active");
    assert.equal(calls.at(-1)!.args.p_quantity, expected);
  });
}

test("rejoining a paid solo team requires one confirmed billable unit", async t => {
  const pending = { ...paid, seats: 1, observed_quantity: 0, pending_member: member };
  let reads = 0;
  const calls = transport(t, {
    billing_request: pending,
    get billing_read() { return reads++ ? paid : pending; },
    "GET /v1/subscriptions/sub_1": subscription(0),
    "POST /v1/subscriptions/sub_1": subscription(1),
  });
  assert.equal((await command("approve", { userId: member, seats: 1 })).status, 200);
  assert.equal(calls.find(c => c.method === "POST" && c.path.includes("subscriptions"))!.params.get("items[0][quantity]"), "1");
  assert.equal(calls.find(c => c.path === "billing_apply")!.args.p_quantity, 1);
});

test("a checkout that completed at the old price is reconciled against current membership", async t => {
  const calls = transport(t, {
    billing_read: { ...base, seats: 3, quantity: 3 },
    "/v1/checkout/sessions/cs_1": session,
    "GET /v1/subscriptions/sub_1": subscription(3),
    "POST /v1/subscriptions/sub_1": subscription(2),
  });
  assert.equal((await event()).status, 200);
  assert.equal(calls.at(-1)!.args.p_quantity, 2);
  assert.equal(calls.at(-1)!.args.p_status, "active");
});

test("cron prorates a departure back to one billed unit for two members", async t => {
  const calls = transport(t, {
    billing_due: [org], billing_read: { ...paid, observed_quantity: 2 },
    "GET /v1/subscriptions/sub_1": subscription(2), "POST /v1/subscriptions/sub_1": subscription(),
  });
  assert.equal((await reconcile(new Request("http://local", { headers: { authorization: "Bearer test-cron" } }))).status, 200);
  assert.equal(calls.find(c => c.path.includes("subscriptions") && c.method === "POST")!.params.get("items[0][quantity]"), "1");
  assert.equal(calls.at(-1)!.args.p_quantity, 1);
});

test("invalid prices and non-owners cannot start a Checkout Session", async t => {
  const routes: Record<string, unknown> = {
    "/v1/prices/price_team": { ...price, recurring: { ...price.recurring, interval: "year" } },
    billing_checkout: Response.json({ code: "42501" }, { status: 403 }),
  };
  const calls = transport(t, routes);
  assert.equal((await command("checkout")).status, 502);
  routes["/v1/prices/price_team"] = price;
  assert.equal((await command("checkout")).status, 403);
  assert.equal(calls.some(c => c.path === "/v1/checkout/sessions"), false);
});

test("a stale read after another worker wins is retried against the new ledger", async t => {
  const routes = { billing_read: paid, "/v1/subscriptions/sub_1": subscription() };
  const calls = transport(t, routes);
  const mocked = globalThis.fetch;
  let first = true;
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await mocked(input, init);
    if (first && calls.at(-1)?.path === "billing_apply") {
      first = false;
      routes.billing_read = { ...paid, revision: 1 };
      routes["/v1/subscriptions/sub_1"] = subscription(1, "canceled");
      return Response.json(false);
    }
    return response;
  });
  assert.equal((await event("invoice.paid", { parent: { subscription_details: { metadata } } })).status, 200);
  assert.deepEqual(calls.filter(c => c.path === "billing_apply").map(c => [c.args.p_revision, c.args.p_status]),
    [[0, "active"], [1, "ended"]]);
});

test("a different Stripe customer cannot claim a team's entitlement", async t => {
  const calls = transport(t, { billing_read: paid, "/v1/subscriptions/sub_1": { ...subscription(), customer: "cus_wrong" } });
  assert.equal((await event()).status, 502);
  assert.equal(calls.some(c => c.path === "billing_apply"), false);
});

test("a subscription with fewer units gets no automatic increase without payer approval", async t => {
  const calls = transport(t, { billing_read: { ...paid, seats: 3, quantity: 2 }, "/v1/subscriptions/sub_1": subscription() });
  assert.equal((await event("customer.subscription.updated", subscription())).status, 200);
  assert.equal(calls.some(c => c.path === "/v1/subscriptions/sub_1" && c.method === "POST"), false);
  assert.equal(calls.at(-1)!.args.p_status, "attention");
});

test("an unpaid invoice restored by Stripe reactivates the team", async t => {
  const calls = transport(t, {
    billing_read: { ...paid, status: "attention" }, "/v1/checkout/sessions/cs_1": session,
    "/v1/subscriptions/sub_1": subscription(),
  });
  assert.equal((await event("invoice.paid", { parent: { subscription_details: { metadata } } })).status, 200);
  assert.equal(calls.at(-1)!.args.p_status, "active");
});

test("a draft renewal keeps a paid team syncing but cannot activate a first checkout", async t => {
  const routes = {
    billing_read: { ...paid } as Ledger,
    "/v1/checkout/sessions/cs_1": session,
    "/v1/subscriptions/sub_1": {
      ...subscription(), latest_invoice: { status: "draft", billing_reason: "subscription_cycle", attempted: false },
    },
  };
  const calls = transport(t, routes);
  assert.equal((await event()).status, 200);
  assert.equal(calls.at(-1)!.args.p_status, "active");
  routes.billing_read = base;
  assert.equal((await event()).status, 200);
  assert.equal(calls.at(-1)!.args.p_status, "attention");
});

test("sandbox setup creates the monthly price and locks self-service seat changes", async t => {
  const { configure } = await import("../scripts/setup-team-billing");
  const empty = { object: "list", data: [], has_more: false };
  const calls = transport(t, {
    "GET /v1/prices": empty, "POST /v1/prices": price,
    "GET /v1/billing_portal/configurations": empty, "POST /v1/billing_portal/configurations": { id: "bpc_void" },
  });
  const { config } = await configure(new Stripe("test", { httpClient: Stripe.createFetchHttpClient() }));
  assert.equal(config.id, "bpc_void");
  const [plan, portal] = calls.filter(c => c.method === "POST");
  assert.equal(plan.params.get("unit_amount"), "2000");
  assert.equal(plan.params.get("recurring[interval]"), "month");
  assert.equal(portal.params.get("features[subscription_update][enabled]"), "false");
  assert.equal(portal.params.get("features[subscription_cancel][mode]"), "at_period_end");
});
