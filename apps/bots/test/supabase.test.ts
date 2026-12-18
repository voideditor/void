import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { supabaseStore } from "../src/supabase";

function responding(value: unknown, status = 200) {
  const asked: { method: string; url: URL; body: Record<string, unknown> }[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    asked.push({ method: init?.method ?? "GET", url: new URL(String(input)), body: JSON.parse(init?.body as string) });
    return Response.json(value, { status });
  }) as typeof globalThis.fetch;
  const client = createClient("https://project.supabase.co", "service-role-key", { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch } });
  return { store: supabaseStore(async () => client), asked };
}

test("a worker claims the run with a single conditional update", async () => {
  const { store, asked } = responding([]);
  const cutoff = "2026-12-08T10:00:00.000Z";
  assert.equal(await store.claimRun("run-id", "model", cutoff), null);
  assert.equal(asked.length, 1);
  const [{ method, url, body }] = asked;
  assert.deepEqual([method, url.pathname], ["PATCH", "/rest/v1/pr_bot_runs"]);
  assert.deepEqual([body.status, body.model], ["running", "model"]);
  assert.equal(url.searchParams.get("id"), "eq.run-id");
  assert.equal(url.searchParams.get("or"), `(status.eq.queued,and(status.eq.running,started_at.lt.${cutoff}))`);
});

test("only an explicit reservation permits a paid request", async () => {
  const { store, asked } = responding(true);
  assert.equal(await store.reserveCall("run-id"), true);
  const [{ method, url, body }] = asked;
  assert.deepEqual([method, url.pathname, body], ["POST", "/rest/v1/rpc/reserve_pr_review_call", { run_id: "run-id" }]);
  for (const result of [false, null, "true", {}]) assert.equal(await responding(result).store.reserveCall("run-id"), false);
  await assert.rejects(responding({ message: "unknown" }, 403).store.reserveCall("run-id"), /Supabase: unknown/);
});
