import { createClient } from "@supabase/supabase-js";
import Stripe from "stripe";
import { siteUrl } from "../site-url";
import { PRODUCTION_URL, SUPABASE_URL } from "../supabase";

export function billingOrigin() {
  return new URL(process.env.BILLING_ORIGIN || siteUrl).origin;
}

export interface BillingTeam {
  id: string;
  name: string;
  seats: number;
  status: "free" | "checkout" | "active" | "attention" | "manual";
  trialEndsAt?: string | null;
  freeMessagesLeft?: number | null;
}

// These modules are imported only by server routes. Never send a ledger or a Stripe error to a client.
export interface Ledger {
  org_id: string;
  payer_id: string;
  attempt_id: string;
  started_at: string;
  session_id: string | null;
  customer_id: string | null;
  subscription_id: string | null;
  revision: number;
  operation_id: string;
  seats: number;
  quantity: number;
  observed_quantity: number;
  pending_member: string | null;
  status: "checkout" | "active" | "attention";
}

export class BillingError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function required(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new BillingError(503, "Team billing isn’t configured. Contact support@voideditor.com.");
  return value;
}

export function stripeClient() {
  const key = required("STRIPE_SECRET_KEY");
  if (/^[rs]k_test_/.test(key) && new URL(SUPABASE_URL).origin === PRODUCTION_URL) {
    throw new BillingError(503, "Use a separate Void database for Stripe test payments.");
  }
  return new Stripe(key, { httpClient: Stripe.createFetchHttpClient(), maxNetworkRetries: 2, timeout: 10_000 });
}

export function database() {
  const db = createClient(SUPABASE_URL, required("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  async function rpc<T>(name: string, args: Record<string, unknown>) {
    const { data, error } = await db.rpc(name, args);
    if (error?.code === "42501") throw new BillingError(403, "Only the team’s billing owner can do that.");
    if (error?.code === "PT409") throw new BillingError(409, error.message);
    if (error) throw new Error("Billing database call failed: " + name + " " + error.code);
    return data as T;
  }

  return {
    async authenticate(token: string) {
      const { data, error } = await db.auth.getUser(token);
      if (error || !data.user) throw new BillingError(401, "Sign in again to manage billing.");
      return data.user.id;
    },
    teams: (p_user: string) => rpc<BillingTeam[]>("billing_teams", { p_user }),
    issueLink: (p_user: string, p_org: string, p_digest: string) =>
      rpc<void>("billing_issue_link", { p_user, p_org, p_digest }),
    link: (p_digest: string, p_exchange_for?: string) =>
      rpc<{ org_id: string; payer_id: string } | null>("billing_link", { p_digest, p_exchange_for }),
    read: (p_org: string, p_user?: string) => rpc<Ledger | null>("billing_read", { p_org, p_user }),
    checkout: (p_org: string, p_user: string) => rpc<Ledger>("billing_checkout", { p_org, p_user }),
    request: (p_org: string, p_user: string, p_member: string, p_seats: number, p_approve: boolean) =>
      rpc<Ledger | null>("billing_request", { p_org, p_user, p_member, p_seats, p_approve }),
    due: () => rpc<string[]>("billing_due", {}),
    apply: (row: Ledger, state: Ledger["status"] | "ended", quantity: number,
      session = row.session_id, customer = row.customer_id, subscription = row.subscription_id) =>
      rpc<boolean>("billing_apply", {
        p_org: row.org_id, p_attempt: row.attempt_id, p_revision: row.revision,
        p_session: session, p_customer: customer, p_subscription: subscription,
        p_status: state, p_quantity: quantity,
      }),
  };
}

export type Store = ReturnType<typeof database>;

export const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

export function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

export function failure(error: unknown) {
  if (error instanceof BillingError) return reply({ error: error.message }, error.status);
  // Keep Stripe payloads (which may include customer details), checkout URLs and tokens out of logs.
  console.error("Team billing failed", error instanceof Stripe.errors.StripeError
    ? { type: error.type, code: error.code, requestId: error.requestId }
    : error instanceof Error ? error.name : "unknown");
  return reply({ error: "Couldn’t update billing. Please try again." }, 502);
}
