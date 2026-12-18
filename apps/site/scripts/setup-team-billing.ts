import Stripe from "stripe";

// One-time setup in a dedicated sandbox. Keep the wider setup key separate from the web app's key.
// Re-running the script finds its own objects even after Stripe's idempotency window has elapsed.
const lookup = "void_team_usd_monthly_v1";

export async function configure(stripe: Stripe) {
  const { data } = await stripe.prices.list({ lookup_keys: [lookup] });
  const price = data[0] ?? await stripe.prices.create({
    lookup_key: lookup, currency: "usd", unit_amount: 2000, recurring: { interval: "month", usage_type: "licensed" },
    product_data: { name: "Void Team" },
  }, { idempotencyKey: lookup });

  const configs = stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  for await (const config of configs) {
    if (config.metadata?.void_team === lookup) return { price, config };
  }
  const config = await stripe.billingPortal.configurations.create({
    name: "Void Team", metadata: { void_team: lookup },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
      subscription_update: { enabled: false },
    },
  }, { idempotencyKey: "portal:" + lookup });
  return { price, config };
}

async function main() {
  const key = process.env.STRIPE_SETUP_KEY;
  if (!key || !/^[rs]k_test_/.test(key)) throw new Error("Use a sandbox key in STRIPE_SETUP_KEY.");
  const { price, config } = await configure(new Stripe(key));
  console.log("STRIPE_TEAM_PRICE_ID=" + price.id);
  console.log("STRIPE_PORTAL_CONFIGURATION_ID=" + config.id);
}

if (process.argv[1]?.endsWith("setup-team-billing.ts")) void main().catch(error => {
  console.error(error instanceof Stripe.errors.StripeError ? error.code || error.type : error.message);
  process.exitCode = 1;
});
