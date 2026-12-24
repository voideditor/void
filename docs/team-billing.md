# Void Team billing

Each upgraded team has its own subscription and Stripe customer. The first member of each team is free. Each additional member costs $20 per month.

| Members on one team | Billable seats | Monthly total |
| --- | --- | --- |
| 1 | 0 | $0 |
| 2 | 1 | $20 |
| 3 | 2 | $40 |
| 4 | 3 | $60 |

For example, an owner with two upgraded teams of three members each pays $40 per team, or $80 per month in total. A one-person team costs $0 and cannot start a new checkout.

Every account can have 20 teams it created, including the starter team. Joining someone else’s team uses no slot. Deletion frees a slot. The separate daily creation quota still applies.

## Free team sync

Solo use stays free. When the server records the first message from a second person on a team, the whole team gets 168 hours of unlimited sync. Inviting people, joining a team and reading messages do not start the week. No payment method, Stripe subscription or scheduled charge is created.

The first ten human messages to the AI count across all tasks on that team, including before and during the trial. AI replies and retries do not count. The first ten are always allowed. A team that has sent six when the week ends can send four more for free. If it has sent 50, the next shared message stays local. The server gates syncing and the AI can still reply locally. After payment, pending shared messages and replies sync automatically.

When someone messages a teammate’s session, the send counts for the person who submitted it as soon as the server saves the request. This can start the trial even if the session owner later declines or the sender revokes the request. Publishing the accepted message costs no additional send. If the team has reached its limit, the server rejects the request and the sender keeps the draft.

The server supplies the trial end time while active, then the number of free messages left. The desktop shows **Free trial** in Team settings. The upgrade card shows the paid Team plan without a trial badge. An unfinished checkout leaves the original deadline in place. A confirmed upgrade uses up the trial. Joining again, switching teams, canceling a subscription or changing a device’s clock cannot restart it.

Existing free teams with at least two senders start a full week when the migration runs because historical sends have no timestamp. Existing paid teams and teams with a subscription requiring payment keep their current billing state.

## How owners get to billing

The Pricing page offers **Individual** for free, **Team** for shared work and **Enterprise** for teams of 100 or more members. **Contact sales** opens the Enterprise inquiry form to discuss single sign-on, custom support SLAs, and security and compliance requirements. Team checkout stays available at any size above one member.

The Team card’s **Upgrade or manage billing** button opens **Team billing**. Signed-out visitors select **Open Void** to go to Team settings in the desktop app. Owners who already have a website session or arrive through a desktop billing link see their team’s name and a single Team card. **Upgrade now** opens Stripe Checkout.

Once signed in, visitors can click their initial in the website header to see their name when available, email address, **Manage billing** and **Sign out**. Signing out here clears the website session in this browser and leaves the desktop app signed in. Invites have their own sign-in form and require explicit confirmation to join.

Desktop billing links hide the account controls while showing their one team, even if another account is signed in to the website.

In **Settings › Team**, the plan row shows Free, Free trial or Team. On a free team, **Manage billing** opens that team’s billing page. Owners with at least two members can upgrade or resume an unfinished checkout. For a paying owner it opens Stripe’s portal directly. **Upgrade to Team** in the sync prompt opens Stripe Checkout directly. These actions use the account already signed in to Void.

The desktop sends its Supabase access token to `POST /api/billing` in the Authorization header. For the upgrade page the API verifies ownership and issues a single-use code valid for 90 seconds. The browser removes the fragment from its address and exchanges the code for a team-specific, secure HttpOnly cookie valid for ten minutes. Only digests are stored in the database. This cookie permits viewing that offer and starting Checkout. It cannot open the portal, approve invites, access other teams or sign the user in to other parts of the website. The server rechecks ownership on use. Use HTTPS and set `BILLING_ORIGIN` to the exact origin serving the page.

A signed-in web visitor sees a team selector only if they own multiple teams. Depending on the selected team, the page lets the owner upgrade, continue checkout, manage billing or fix a payment. Teams with separately managed billing are read-only. Returning from Stripe shows instructions only. The `void-desktop://billing` link opens Team settings and carries no credentials.

## Deployment order

1. Start in a separate [Stripe sandbox](https://docs.stripe.com/sandboxes) and a separate Supabase project. Install dependencies with `pnpm install --frozen-lockfile`. Apply the existing migrations in order through [billing](../supabase/migrations/20261218050000_team_billing.sql), [team creation](../supabase/migrations/20261218060000_team_creation_limit.sql), [desktop billing links](../supabase/migrations/20261218061000_billing_handoff.sql), [team trials](../supabase/migrations/20261218070000_team_trial.sql), [invite team name](../supabase/migrations/20261218080000_invite_team_name.sql), [first seat free](../supabase/migrations/20261218080001_first_team_seat_free.sql), [teammate messages](../supabase/migrations/20261218084231_teammate_messages.sql) and [chat request revocation](../supabase/migrations/20261218094131_chat_request_revoke.sql). Keep `void_plan_private` and `void_chat_private` outside the Supabase Data API’s exposed schemas. For Google sign-in, include `https://voideditor.com/login` alongside the existing invite redirects in the Supabase Auth redirect allowlist. Include the equivalent URLs for the test site in its own project.
2. In the sandbox, use a temporary sandbox key with product, price and customer portal configuration permissions in `STRIPE_SETUP_KEY`. Run `pnpm --filter @void/site exec node --import tsx scripts/setup-team-billing.ts`. This creates or reuses the price and portal configuration. It prints two configuration IDs and refuses live keys. Keep the setup key off the deployed site.
3. Register a Stripe snapshot webhook at `https://<site>/api/billing/webhook` for this account using the SDK’s API version (`2026-12-16.endive` with stripe-node 23.4.0). Use the events below. For local development, use `stripe listen --forward-to localhost:3000/api/billing/webhook` in the dedicated sandbox and the listener’s signing secret.
4. Set the variables below on the Next.js site. Keep credentials in the hosting provider’s secret store. Deploy the site, verify signed webhook deliveries and verify the scheduled route runs. Only then distribute the desktop build with the new upgrade controls.
5. For launch, create a live monthly USD 20.00 per-unit licensed recurring Price on a product named Void: Checkout reads “Subscribe to Void”. Checkout, the portal, receipts and card statements show the account’s public business name, icon and statement descriptor, so set them to Void, Void’s icon and `VOIDEDITOR.COM` in the Dashboard’s [public details](https://dashboard.stripe.com/settings/business-details) and [branding](https://dashboard.stripe.com/settings/branding). Set up the [Stripe portal](https://docs.stripe.com/customer-management/integrate-customer-portal) with invoice history, payment method updates and cancellation at period end enabled. Disable plan changes, quantity changes and pauses. Register the live webhook and use the corresponding live IDs, keys and signing secret. Use the standard Stripe checkout and billing domains. Verify the business’s [Stripe Tax settings and registrations](https://docs.stripe.com/billing/taxes/collect-taxes) before launch. Automatic tax collection is off in this implementation.

### Site configuration

| Variable | Value |
| --- | --- |
| `STRIPE_SECRET_KEY` | Server-only restricted key. Allow Price reads, Checkout Session reads and writes, Subscription reads and writes, invoice and charge reads including invoice payments, portal configuration reads and portal session creation. |
| `STRIPE_TEAM_PRICE_ID` | The environment’s recurring Price ID. Keep it stable for existing subscriptions. |
| `STRIPE_PORTAL_CONFIGURATION_ID` | The environment’s portal configuration ID. |
| `STRIPE_WEBHOOK_SECRET` | The signing secret for this endpoint and environment. |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Supabase service key for this database. |
| `CRON_SECRET` | A separate high-entropy secret for the reconciliation scheduler. |
| `BILLING_ORIGIN` | Trusted site origin for return pages. Defaults to `https://voideditor.com`. Set it to the local or test site when testing. |
| `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The test project’s public URL and publishable key for both the website and Auth. The defaults point to the desktop’s production project. The server refuses sandbox Stripe keys with that database. |

Do not place service or Stripe secrets in `NEXT_PUBLIC_*`, desktop configuration, URLs or source files.

### Required events

- `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`
- `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`
- `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.marked_uncollectible`, `invoice.voided`
- `charge.refunded`, `charge.dispute.created`, `radar.early_fraud_warning.created`

The handler checks the raw body against the Stripe signature, then retrieves current state using stored IDs. An active subscription with a paid initial checkout and invoice grants access. A pending renewal draft leaves existing access in place. Failed payment or a paused subscription removes the grant. A recovered payment restores it. A scheduled cancellation keeps access through the paid term. Refund, dispute and fraud events log `Void billing review` with the event, subscription and invoice IDs for review. Configure alerts for this log and for failing webhook or scheduler requests. The handler does not issue refunds or decide disputes.

## Moving existing teams to the first free seat

Keep the existing $20 monthly Stripe Price. Deploy the billing code and the [migration](../supabase/migrations/20261218080001_first_team_seat_free.sql) together. The migration queues subscriptions whose saved quantity differs from the new total and invalidates older pending updates. Run the reconciliation job after rollout and verify the queue drains. It expires open Checkout Sessions at outdated prices and prorates decreases on active subscriptions. If an old checkout completed in the meantime, the worker checks the subscription against current membership. Verify past-due subscriptions again when payment recovers.

A subscribed team reduced to one person retains its subscription with zero billable units. Adding a second person requires fresh payer approval. When a free team returns to one person, sync resumes without resetting its original trial or message history.

## Seat changes and recovery

The invite page uses the [invite name lookup](../supabase/migrations/20261218080000_invite_team_name.sql). Apply that migration before releasing the page. Anyone with a valid invite can see the current team name. Signed-out visitors see **Join {team name}** and sign in first. The **Join a new team** confirmation shows the team name and the email from the visitor’s Void session in that browser. The invite link contains no email address and a desktop billing link cannot sign someone in to accept an invitation.

Only **Join team** accepts the invite. If the account has changed in another tab, the visitor sees the current account and confirms again. Resetting the link invalidates the preview and acceptance. See the [invite checks](../supabase/tests/invite_team_name.sql).

On a free team, **Join team** adds the person immediately. On a team with an active paid subscription, it creates a request under **Settings › Team › Join requests** in the desktop app. The payer must approve every new member, even when only one person remains on the subscription. Sharing the link and reaching the sync limit never create requests.

**Approve** shows the current and new monthly totals. Adding a second member changes the bill from $0 to $20 per month. Adding a third changes it from $20 to $40. After confirmation, the server checks the current roster against the displayed quote, makes a [prorated Stripe update](https://docs.stripe.com/billing/subscriptions/prorations), then commits membership. Prorations appear on the next invoice. Removing a member queues a recalculation in the same database transaction. Resetting an invite invalidates its outstanding requests.

[Vercel Cron](https://vercel.com/docs/cron-jobs/manage-cron-jobs) runs `GET /api/billing/reconcile` every five minutes with `Authorization: Bearer <CRON_SECRET>`. This interval requires a [plan supporting sub-daily jobs](https://vercel.com/docs/cron-jobs/usage-and-pricing). With another scheduler, remove the Vercel schedule and use the same authenticated request. Preview deployments need a separate scheduler or manual invocation. It handles removals, interrupted approvals, abandoned checkouts and daily rechecks. Expired checkout attempts release their reservation after one hour. Delete the team only after checkout expires or its subscription ends.

## Verification

- Run `pnpm --filter @void/site test:billing` for signed webhook, checkout, portal, security, retry and proration tests using simulated Stripe and Supabase HTTP responses.
- Run the [trial](../supabase/tests/team_trial.sql), [sync](../supabase/tests/team_sync_limits.sql), [billing](../supabase/tests/team_billing.sql), [team limit](../supabase/tests/team_plans.sql), [desktop link](../supabase/tests/billing_handoff.sql) and [teammate messages](../supabase/tests/teammate_messages.sql) SQL checks against a disposable migrated database. The tests use synthetic accounts and roll back.
- The mocked desktop flow, `apps/desktop/e2e/team-limits.js`, runs in GitHub Actions on every pull request. To run just it on a pushed branch, use `gh workflow run e2e.yml --ref <branch> -f checks=team-limits`.
- Before launch, check that a one-person team cannot start checkout. With two test members, verify sandbox Checkout shows $20 for one billable seat. A browser return alone grants nothing. A paid webhook resumes sync.
- Have a third person accept an invite. Verify the Stripe quantity stays at one until the payer approves, then rises to two ($40 per month). Remove a member, run reconciliation and check the quantity returns to one. Remove the second member and verify the monthly total falls to $0. With the subscription still active, verify that adding a second member again requires approval at $20 per month.
- Exercise payment recovery and cancellation. Confirm the active row in `public.team_subscriptions` follows payment status and paused local messages upload once on recovery.
