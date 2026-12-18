# Void Team billing

Each upgraded team has its own subscription and Stripe customer. One or two current members cost $20 total per month. With three or more, each member costs $20 per month. Every account can have 20 teams it created, including the starter team. Joining someone else’s team uses no slot. Deletion frees a slot. The separate daily creation quota still applies.

## Free team sync

Solo use stays free. When the server records the first message from a second person on a team, the whole team gets 168 hours of unlimited sync. Inviting people, joining a team and reading messages do not start the week. No payment method, Stripe subscription or scheduled charge is created.

The first ten human messages to the AI count across all tasks on that team, including before and during the trial. AI replies and retries do not count. The first ten are always allowed. A team that has sent six when the week ends can send four more for free. If it has sent 50, the next shared message stays local. The server gates syncing and the AI can still reply locally. After payment, pending shared messages and replies sync automatically.

The server supplies the trial end time while active, then the number of free messages left. The desktop shows **Free trial** in Team settings. **Manage billing** shows the end time in the browser’s time zone and lets the owner upgrade immediately. An unfinished checkout leaves the original deadline in place. A confirmed upgrade uses up the trial. Joining again, switching teams, canceling a subscription or changing a device’s clock cannot restart it.

Existing free teams with at least two senders start a full week when the migration runs because historical sends have no timestamp. Existing paid teams and teams with a subscription requiring payment keep their current billing state.

## How owners get to billing

The Pricing page shows **Log in** above the plans. Google or email sign-in returns visitors to Pricing. Once signed in, their initial in the website header opens a menu with their name when available, email address, **Manage billing** and **Sign out**. Signing out here clears the website session in this browser and leaves the desktop app signed in. Invites have their own sign-in form and require explicit confirmation to join.

Desktop billing links hide the account controls while showing their one team, even if another account is signed in to the website.

In **Settings › Team**, the plan row shows Free, Free trial or Team. **Manage billing** opens the selected team's offer for a free team or resumes an unfinished checkout. For a paying owner it opens Stripe’s portal directly. **Upgrade to Team** in the sync prompt opens Stripe Checkout directly. These actions use the account already signed in to Void.

The desktop sends its Supabase access token to `POST /api/billing` in the Authorization header. For the upgrade page the API verifies ownership and issues a single-use code valid for 90 seconds. The browser removes the fragment from its address and exchanges the code for a team-specific, secure HttpOnly cookie valid for ten minutes. Only digests are stored in the database. This cookie permits viewing that offer and starting Checkout. It cannot open the portal, approve invites, access other teams or sign the user in to other parts of the website. The server rechecks ownership on use. Use HTTPS and set `BILLING_ORIGIN` to the exact origin serving the page.

Direct visitors from **Pricing** can open Void or sign in on the web. A signed-in web visitor sees a team selector only if they own multiple teams. Each team has one action to upgrade, continue checkout, manage billing or fix a payment. Teams billed separately are read-only. Returning from Stripe shows instructions only. The `void-desktop://billing` link opens Team settings and carries no credentials.

## Deployment order

1. Start in a separate [Stripe sandbox](https://docs.stripe.com/sandboxes) and a separate Supabase project. Install dependencies with `pnpm install --frozen-lockfile`. Apply the existing migrations in order through [billing](../supabase/migrations/20261218050000_team_billing.sql), [team creation](../supabase/migrations/20261218060000_team_creation_limit.sql), [desktop billing links](../supabase/migrations/20261218061000_billing_handoff.sql) and [team trials](../supabase/migrations/20261218070000_team_trial.sql). Keep `void_plan_private` outside the Supabase Data API’s exposed schemas. For Google sign-in, include `https://void-dispatch.com/login` and `https://void-dispatch.com/billing` alongside the existing invite redirects in the Supabase Auth redirect allowlist. Include the equivalent URLs for the test site in its own project.
2. In the sandbox, use a temporary sandbox key with product, price and customer portal configuration permissions in `STRIPE_SETUP_KEY`. Run `pnpm --filter @void/site exec node --import tsx scripts/setup-team-billing.ts`. This creates or reuses the price and portal configuration. It prints two configuration IDs and refuses live keys. Keep the setup key off the deployed site.
3. Register a Stripe snapshot webhook at `https://<site>/api/billing/webhook` for this account using the SDK’s API version (`2026-12-16.endive` with stripe-node 23.4.0). Use the events below. For local development, use `stripe listen --forward-to localhost:3000/api/billing/webhook` in the dedicated sandbox and the listener’s signing secret.
4. Set the variables below on the Next.js site. Keep credentials in the hosting provider’s secret store. Deploy the site, verify signed webhook deliveries and verify the scheduled route runs. Only then distribute the desktop build with the new upgrade controls.
5. For launch, create a live monthly USD 20.00 per-unit licensed recurring Price for Void Team. Set up the [Stripe portal](https://docs.stripe.com/customer-management/integrate-customer-portal) with invoice history, payment method updates and cancellation at period end enabled. Disable plan changes, quantity changes and pauses. Register the live webhook and use the corresponding live IDs, keys and signing secret. Use the standard Stripe checkout and billing domains. Verify the business’s [Stripe Tax settings and registrations](https://docs.stripe.com/billing/taxes/collect-taxes) before launch. Automatic tax collection is off in this implementation.

### Site configuration

| Variable | Value |
| --- | --- |
| `STRIPE_SECRET_KEY` | Server-only restricted key. Allow Price reads, Checkout Session reads and writes, Subscription reads and writes, invoice and charge reads including invoice payments, portal configuration reads and portal session creation. |
| `STRIPE_TEAM_PRICE_ID` | The environment’s recurring Price ID. Keep it stable for existing subscriptions. |
| `STRIPE_PORTAL_CONFIGURATION_ID` | The environment’s portal configuration ID. |
| `STRIPE_WEBHOOK_SECRET` | The signing secret for this endpoint and environment. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase service key for this database. |
| `CRON_SECRET` | A separate high-entropy secret for the reconciliation scheduler. |
| `BILLING_ORIGIN` | Trusted site origin for return pages. Defaults to `https://void-dispatch.com`. Set it to the local or test site when testing. |
| `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The test project’s public URL and publishable key for both the website and Auth. The defaults point to the desktop’s production project. The server refuses sandbox Stripe keys with that database. |

Do not place service or Stripe secrets in `NEXT_PUBLIC_*`, desktop configuration, URLs or source files.

### Required events

- `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`
- `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`
- `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.marked_uncollectible`, `invoice.voided`
- `charge.refunded`, `charge.dispute.created`, `radar.early_fraud_warning.created`

The handler checks the raw body against the Stripe signature, then retrieves current state using stored IDs. An active subscription with a paid initial checkout and invoice grants access. A pending renewal draft leaves existing access in place. Failed payment or a paused subscription removes the grant. A recovered payment restores it. A scheduled cancellation keeps access through the paid term. Refund, dispute and fraud events log `Void billing review` with the event, subscription and invoice IDs for review. Configure alerts for this log and for failing webhook or scheduler requests. The handler does not issue refunds or decide disputes.

## Seat changes and recovery

The invite page uses the [invite name lookup](../supabase/migrations/20261218080000_invite_team_name.sql). Apply that migration before releasing the page. Anyone with a valid invite can see the current team name. Signed-out visitors see **Join {team name}** and sign in first. The **Join a new team** confirmation shows the team name and the email from the visitor’s Void session in that browser. The invite link contains no email address and a desktop billing link cannot sign someone in to accept an invitation.

Only **Join team** accepts the invite. If the account has changed in another tab, the visitor sees the current account and confirms again. Resetting the link invalidates the preview and acceptance. See the [invite checks](../supabase/tests/invite_team_name.sql).

When someone accepts an invite link and joining would raise the bill, the desktop shows their name under **Settings › Team › Join requests**. Only the payer can approve it. The sync limit never creates a join request. The server checks the current roster against the displayed quote, makes a [prorated Stripe update](https://docs.stripe.com/billing/subscriptions/prorations), then commits membership. For two to three members, the monthly total changes from $20 to $60. Prorations appear on the next invoice. Removing a member queues a recalculation in the same database transaction. Resetting an invite invalidates its outstanding requests.

[Vercel Cron](https://vercel.com/docs/cron-jobs/manage-cron-jobs) runs `GET /api/billing/reconcile` every five minutes with `Authorization: Bearer <CRON_SECRET>`. This interval requires a [plan supporting sub-daily jobs](https://vercel.com/docs/cron-jobs/usage-and-pricing). With another scheduler, remove the Vercel schedule and use the same authenticated request. Preview deployments need a separate scheduler or manual invocation. It handles removals, interrupted approvals, abandoned checkouts and daily rechecks. Expired checkout attempts release their reservation after one hour. Delete the team only after checkout expires or its subscription ends.

## Verification

- Run `pnpm --filter @void/site test:billing` for signed webhook, checkout, portal, security, retry and proration tests using simulated Stripe and Supabase HTTP responses.
- Run the [trial](../supabase/tests/team_trial.sql), [sync](../supabase/tests/team_sync_limits.sql), [billing](../supabase/tests/team_billing.sql), [team limit](../supabase/tests/team_plans.sql) and [desktop link](../supabase/tests/billing_handoff.sql) SQL checks against a disposable migrated database. The tests use synthetic accounts and roll back.
- Run `pnpm --filter @void/desktop build` and `node apps/desktop/e2e/team-limits.js` for the mocked desktop flow.
- Before launch, use a real sandbox Checkout with two test members. Verify checkout shows $20, a browser return alone grants nothing, a paid webhook resumes sync, a third invitation waits for approval, and Stripe quantity changes to three only after approval. Remove a member, run reconciliation and check quantity returns to one. Exercise payment recovery and cancellation. Confirm the active row in `public.team_subscriptions` follows payment status and paused local messages upload once on recovery.
