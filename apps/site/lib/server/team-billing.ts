import type Stripe from "stripe";
import { billableSeats } from "../team-price";
import { BillingError, billingOrigin, required, type Ledger, type Store } from "./billing-store";

export function id(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id ?? null;
}

function validPrice(price: Stripe.Price) {
  return price.id === required("STRIPE_TEAM_PRICE_ID") && price.currency === "usd" &&
    price.unit_amount === 2000 && Number(price.unit_amount_decimal?.toString()) === 2000 &&
    price.billing_scheme === "per_unit" && !price.transform_quantity &&
    price.recurring?.interval === "month" && price.recurring.interval_count === 1 && price.recurring.usage_type === "licensed";
}

function matches(row: Ledger, meta: Stripe.Metadata | null) {
  return meta?.void_attempt === row.attempt_id && meta.void_org === row.org_id && meta.void_payer === row.payer_id;
}

function returnUrl(result: "success" | "cancel" | "portal") {
  return new URL("/billing?return=" + result, billingOrigin()).href;
}

function sessionParams(row: Ledger): Stripe.Checkout.SessionCreateParams {
  const metadata = { void_org: row.org_id, void_payer: row.payer_id, void_attempt: row.attempt_id };
  // The random attempt UUID also supplies a stable eight-letter suffix on retries.
  const suffix = row.attempt_id.slice(0, 8).replace(/[0-9a-f]/gi, c => String.fromCharCode(97 + parseInt(c, 16)));
  return {
    mode: "subscription",
    integration_identifier: "void_team_" + suffix,
    client_reference_id: row.attempt_id,
    metadata,
    line_items: [{ price: required("STRIPE_TEAM_PRICE_ID"), quantity: row.quantity }],
    subscription_data: { metadata, billing_mode: { type: "flexible" } },
    adaptive_pricing: { enabled: false },
    expires_at: Math.floor(Date.parse(row.started_at) / 1000) + 3600,
    success_url: returnUrl("success"),
    cancel_url: returnUrl("cancel"),
  };
}

const retry = () => new BillingError(409, "Billing changed while you were here. Refresh and try again.");

// Checkout freezes its quantity for idempotent retries. Never reuse an old quote
// after a change in membership or a migration to a different seat price.
const staleCheckout = (row: Ledger) =>
  row.status === "checkout" && (row.seats < 2 || row.quantity !== billableSeats(row.seats));

export class TeamBilling {
  constructor(private db: Store, private stripe: Stripe) {}

  async checkout(org: string, payer: string) {
    // Never accept a first payment on a partially configured deployment.
    required("STRIPE_WEBHOOK_SECRET");
    required("STRIPE_PORTAL_CONFIGURATION_ID");
    required("CRON_SECRET");
    const price = await this.stripe.prices.retrieve(required("STRIPE_TEAM_PRICE_ID"));
    if (!validPrice(price) || !price.active) throw new Error("Invalid Team price");
    // The RPC verifies ownership and snapshots the price quantity under the team's lock.
    // Concurrent clicks (including from another device) get the very same Checkout Session.
    for (let attempt = 0; attempt < 3; attempt++) {
      const row = await this.db.checkout(org, payer);
      if (staleCheckout(row)) {
        await this.refresh(org, row.attempt_id);
        if (row.seats < 2) throw new BillingError(409, "Your first seat is free. Invite a teammate before upgrading.");
        continue;
      }
      const params = sessionParams(row);
      if (!row.session_id && params.expires_at! <= Date.now() / 1000 + 1800) {
        // Stripe requires 30 minutes of remaining lifetime. Never hand out a URL until its ID is saved.
        await this.db.apply(row, "ended", 0);
        continue;
      }
      const session = row.session_id
        ? await this.stripe.checkout.sessions.retrieve(row.session_id)
        : await this.stripe.checkout.sessions.create(params, { idempotencyKey: "checkout:" + row.attempt_id });
      if (!matches(row, session.metadata)) throw new Error("Unexpected checkout");
      if (session.status === "expired") {
        await this.db.apply(row, "ended", 0, session.id);
        continue;
      }
      if (session.status !== "open" || !session.url)
        throw new BillingError(409, "Checkout is complete. Waiting for payment confirmation.");
      if (!row.session_id && !await this.db.apply(row, "checkout", 0, session.id)) continue;
      return { url: session.url };
    }
    throw retry();
  }

  async portal(org: string, payer: string) {
    const row = await this.db.read(org, payer);
    if (!row?.customer_id || !row.subscription_id) throw new BillingError(409, "No subscription to manage.");
    const config = await this.stripe.billingPortal.configurations.retrieve(required("STRIPE_PORTAL_CONFIGURATION_ID"));
    const features = config.features;
    if (!config.active || features.subscription_update.enabled || features.subscription_pause?.enabled || !features.invoice_history.enabled ||
        !features.payment_method_update.enabled || !features.subscription_cancel.enabled ||
        features.subscription_cancel.mode !== "at_period_end") throw new Error("Invalid portal configuration");
    const session = await this.stripe.billingPortal.sessions.create({
      customer: row.customer_id, configuration: config.id, return_url: returnUrl("portal"),
    });
    return { url: session.url };
  }

  async decide(org: string, payer: string, member: string, seats: number, approve: boolean) {
    const row = await this.db.request(org, payer, member, seats, approve);
    if (approve && row) {
      await this.refresh(org, row.attempt_id);
      const current = await this.db.read(org, payer);
      if (!current || current.status !== "active" || current.pending_member)
        throw new BillingError(409, "Seat change pending. Check the team’s billing status before retrying.");
    }
    return { ok: true };
  }

  // Always retrieve current state. Retried or reordered events converge on that state, including when
  // an invoice event precedes Checkout. Compare-and-set protects a newer membership or payment change.
  async refresh(org: string, attempt?: string) {
    for (let i = 0; i < 4; i++) {
      const row = await this.db.read(org);
      if (!row || (attempt && row.attempt_id !== attempt)) return;
      if (await this.reconcile(row)) return;
    }
    throw retry();
  }

  private async reconcile(row: Ledger) {
    if (!row.session_id) {
      // Only unreturned, abandoned attempts may be discarded without checking with Stripe.
      if (!staleCheckout(row) && Date.now() - Date.parse(row.started_at) < 3600_000) return true;
      return this.db.apply(row, "ended", 0);
    }
    let customer = row.customer_id;
    let subscription = row.subscription_id;
    let firstPayment = true;
    if (!subscription || row.status === "attention") {
      let session = await this.stripe.checkout.sessions.retrieve(row.session_id);
      if (!matches(row, session.metadata) || session.client_reference_id !== row.attempt_id ||
          session.mode !== "subscription") throw new Error("Unexpected session identity");
      if (session.status === "open" && staleCheckout(row)) {
        session = await this.stripe.checkout.sessions.expire(row.session_id);
      }
      if (session.status === "expired") return this.db.apply(row, "ended", 0);
      if (session.status !== "complete") return true;
      customer = id(session.customer);
      subscription = id(session.subscription);
      firstPayment = session.payment_status === "paid";
      if (!subscription || !customer) throw new Error("Missing Checkout subscription");
    }

    const sub = await this.stripe.subscriptions.retrieve(subscription, { expand: ["latest_invoice"] });
    if (!matches(row, sub.metadata) || id(sub.customer) !== customer || sub.id !== subscription)
      throw new Error("Unexpected subscription identity");
    const save = (state: Ledger["status"] | "ended", quantity: number) =>
      this.db.apply(row, state, quantity, row.session_id, customer, subscription);
    if (sub.status === "canceled" || sub.status === "incomplete_expired") return save("ended", 0);
    const item = sub.items.data[0];
    const invoice = sub.latest_invoice;
    // A renewal can be a draft while Stripe finalizes it. A currently paid team keeps syncing
    // during that window. New activations and recoveries always require a paid invoice.
    const pendingRenewal = row.status === "active" && typeof invoice === "object" && invoice &&
      invoice.billing_reason === "subscription_cycle" && !invoice.attempted &&
      (invoice.status === "draft" || invoice.status === "open");
    if (!item || sub.items.data.length !== 1 || sub.items.has_more || !validPrice(item.price) ||
        item.quantity == null || item.quantity < 0 || !firstPayment || sub.status !== "active" || sub.pause_collection ||
        !invoice || typeof invoice === "string" || (invoice.status !== "paid" && !pendingRenewal)) {
      return save("attention", item?.quantity ?? 0);
    }

    // A completed checkout may have been paid just as a member left. Charge
    // only for the current roster, including zero units for a remaining owner.
    const target = billableSeats(row.seats + (row.pending_member ? 1 : 0));
    let quantity = item.quantity;
    // Never raise a bill based on an untrusted quantity, a join link, or a manual portal change.
    // A pending approval is committed as a member by billing_apply only after Stripe agrees.
    if (quantity < target && !row.pending_member) return save("attention", quantity);
    if (quantity !== target) {
      const updated = await this.stripe.subscriptions.update(subscription, {
        items: [{ id: item.id, quantity: target }],
        proration_behavior: "create_prorations",
        payment_behavior: "error_if_incomplete",
      }, { idempotencyKey: "seats:" + row.operation_id });
      const adjusted = updated.items.data[0];
      if (updated.status !== "active" || adjusted?.id !== item.id || adjusted.quantity !== target)
        throw new Error("Unconfirmed seat adjustment");
      quantity = adjusted.quantity;
    }
    return save("active", quantity);
  }
}
