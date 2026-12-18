import type Stripe from "stripe";
import { database, failure, reply, required, stripeClient, uuid } from "../../../../lib/server/billing-store";
import { id, TeamBilling } from "../../../../lib/server/team-billing";

export const runtime = "nodejs";

// This Stripe account can also sell other products. Route only events tied to a Void attempt.
// The metadata identifies a row. Access always depends on the saved session and fresh Stripe reads.
async function target(stripe: Stripe, event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired":
      return event.data.object.metadata;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      return event.data.object.metadata;
    case "invoice.paid":
    case "invoice.payment_failed":
    case "invoice.payment_action_required":
    case "invoice.marked_uncollectible":
    case "invoice.voided":
      return event.data.object.parent?.subscription_details?.metadata;
    case "charge.dispute.created":
    case "charge.refunded":
    case "radar.early_fraud_warning.created": {
      // Flag these for support review without automatically canceling or refunding a customer.
      const chargeId = event.type === "charge.refunded" ? event.data.object.id : id(event.data.object.charge);
      if (!chargeId) return;
      const intent = id((await stripe.charges.retrieve(chargeId)).payment_intent);
      if (!intent) return;
      const payments = await stripe.invoicePayments.list({
        payment: { type: "payment_intent", payment_intent: intent }, expand: ["data.invoice"],
      });
      for (const { invoice } of payments.data) {
        if (typeof invoice === "string" || invoice.deleted) continue;
        const details = invoice.parent?.subscription_details;
        if (details?.metadata?.void_attempt) {
          console.warn("Void billing review", event.type, event.id, id(details.subscription), invoice.id);
          return details.metadata;
        }
      }
    }
  }
}

export async function POST(request: Request) {
  const signature = request.headers.get("stripe-signature");
  if (!signature) return reply({ error: "Missing signature" }, 400);
  try {
    const stripe = stripeClient();
    const secret = required("STRIPE_WEBHOOK_SECRET");
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(await request.text(), signature, secret);
    } catch {
      return reply({ error: "Invalid signature" }, 400);
    }
    const meta = await target(stripe, event);
    if (uuid(meta?.void_org) && uuid(meta?.void_attempt)) {
      await new TeamBilling(database(), stripe).refresh(meta.void_org, meta.void_attempt);
    }
    return reply({ received: true });
  } catch (error) {
    // Non-2xx tells Stripe to retry. No event is acknowledged before the database change commits.
    return failure(error);
  }
}
