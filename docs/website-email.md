# Website and billing emails

## Mobile download links

Phones and tablets show **Send email**. A signed-in visitor can edit the suggested email before sending. No login is required. The link opens [Void](https://voideditor.com/) on the receiving computer, where Download chooses the installer for its OS and processor. Browser platform hints and the user agent distinguish mobile devices from desktops, including ARM desktops. The iPad fallback uses a Mac user agent with multiple touch points. Window width only affects layout.

The website calls `POST /api/download-email` with a single `email` field. The server reserves a send in Postgres and calls [Resend](https://resend.com/docs/api-reference/emails/send-email) directly. The UI shows success only after Resend accepts the email. Inbox delivery can still fail. Use the Resend dashboard to check bounces and suppressions.

### Enable automatic delivery

1. Apply the [quota migration](../supabase/migrations/20261218080002_download_email_limits.sql) to the site's Supabase database after the database guardrails and Data API concurrency migrations. Verify it with [the quota tests](../supabase/tests/download_email_limits.sql) in a disposable database.
2. Use a [verified Resend domain](https://resend.com/domains) and create a [sending-only API key](https://resend.com/api-keys) scoped to that domain. The website uses `notifications@voideditor.com`.
3. In [Vercel](https://vercel.com/glass-devtools), open the project serving `voideditor.com`. Set the following values under **Settings › Environment Variables** before building and deploying. Use separate test credentials and a separate database for previews.

| Name | Value |
| --- | --- |
| `CRON_SECRET` | Random secret shared with Vercel Cron for scheduled team notices and billing reconciliation |
| `RESEND_API_KEY` | Server-side sending key, stored as a secret |
| `RESEND_FROM_EMAIL` | Bare sender address on the verified domain |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side key for the same project as `NEXT_PUBLIC_SUPABASE_URL`, stored as a secret |

4. Redeploy the website. The mobile dialog always offers an email field and **Copy link**. The API checks the settings on each request. If settings are missing or delivery cannot be confirmed, visitors can choose **Try again** or **Copy link**. Void never opens a mail app. Keep API keys out of client bundles and logs.
5. Run `pnpm --filter @void/site test:downloads` for offline tests. Check a wide tablet and a narrow desktop. In a configured test deployment, use a controlled test inbox and verify the sender, the link, and the installer on the receiving computer.

### Abuse controls

Only the recipient comes from the visitor. The sender, subject, body and URL are fixed by the server. No account information, invoice data, invitation token or desktop sign-in link enters the email. Addresses are not added to a list. Quota rows use separate keyed digests of the recipient and network. The website uses [Vercel's forwarded IP](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for), grouping IPv6 by /64. Requests missing a usable address share one network allowance.

| Scope | Per UTC hour | Per UTC day |
| --- | ---: | ---: |
| Email address | 3 | 5 |
| Network | 10 | 40 |
| Site | 200 | 1,000 |

Reservations count attempts, including provider errors. If Postgres cannot authorize the attempt, the server skips sending. Each address gets one [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys) per five-minute window. Supabase removes earlier days' counters on the next successful reservation.

## Payment emails

[Stripe Checkout](https://docs.stripe.com/api/checkout/sessions/create) collects a separate billing email for each team's subscription. That address may differ from the payer's login. Review account-wide settings before changing anything for a shared Stripe account.

- Use [Customer emails](https://dashboard.stripe.com/settings/emails) for receipts and refunds. Do not duplicate them through Resend.
- Under [Subscriptions and emails](https://dashboard.stripe.com/settings/billing/automatic), review failed card and bank debit notices, expiring cards, and the Stripe-hosted confirmation link for payments requiring customer action. Upcoming renewal reminders are a separate choice.
- Keep [billing webhooks](team-billing.md) active. Email delivery never controls team access.

## Team notifications

The site sends two notices to one confirmed team owner through Resend. No email is sent to other team members. Edit [the website templates](../apps/site/lib/server/email-templates.ts) for all three messages sent directly by the site. Edit [the account templates](account-email.md) separately.

| Subject | Trigger |
| --- | --- |
| Your Void download link | A visitor submits the mobile email form |
| Your Void Team trial ends soon | Between 24 hours and one hour before the end of the free week, once the team has used ten messages |
| Message sync is paused for your Void team | At the end of the free week or on the tenth message, whichever comes later |

Apply [team_emails.sql](../supabase/migrations/20261218193014_team_emails.sql) after the team trial and existing server permissions migrations. Run [the database tests](../supabase/tests/team_emails.sql) in an isolated database. The migration skips historical pauses. It creates a private queue with at most one record per team and notice type. It stores no address or message content.

The [Vercel cron job](../apps/site/vercel.json) calls [the worker](../apps/site/app/api/billing/team-emails/route.ts) every five minutes. Keep `CRON_SECRET` in production on Vercel. It also authenticates billing reconciliation. The worker does not require Stripe keys. It checks the team immediately before sending and skips active checkouts, subscriptions, previously upgraded teams, unverified or disabled owners and teams without two current members who have sent messages. Notifications use the public billing page, without a login credential. A team owner with multiple teams can select the named team there.

Only the service role can claim a notice. Each claim expires in five minutes. The worker uses the same event ID as the [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys) on every attempt. Failures retry with increasing delays starting at 15 minutes. Retries stop after six attempts, 23 hours from the notice time, or a change of recipient or team details. A provider outage stops the current run. If a run fails, check its Vercel status and Resend delivery logs before retrying. Emails never grant access, charge a card or change sync.

Run `pnpm --filter @void/site test:emails` to test the worker, templates, account setup and download form with simulated providers. After environment variables are present, deploy the site, confirm that Vercel Cron is active and use an authorized test inbox to verify delivery.
