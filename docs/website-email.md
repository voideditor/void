# Website and billing emails

## Mobile download links

Phones and tablets show **Send email**. A signed-in visitor can edit the suggested email before sending. No login is required. The link opens [Void](https://void-dispatch.com/) on the receiving computer, where Download chooses the installer for its OS and processor. Browser platform hints and the user agent distinguish mobile devices from desktops, including ARM desktops. The iPad fallback uses a Mac user agent with multiple touch points. Window width only affects layout.

The website calls `POST /api/download-email` with a single `email` field. The server reserves a send in Postgres and calls [Resend](https://resend.com/docs/api-reference/emails/send-email) directly. The UI shows success only after Resend accepts the email. Inbox delivery can still fail. Use the Resend dashboard to check bounces and suppressions.

### Enable automatic delivery

1. Apply the [quota migration](../supabase/migrations/20261218080002_download_email_limits.sql) to the site's Supabase database after the database guardrails and Data API concurrency migrations. Verify it with [the quota tests](../supabase/tests/download_email_limits.sql) in a disposable database.
2. Use a [verified Resend domain](https://resend.com/domains) and create a [sending-only API key](https://resend.com/api-keys) scoped to that domain. A suggested sender is `downloads@void-dispatch.com`.
3. In the [site's Vercel environment](https://vercel.com/glass-devtools/void-dispatch/settings/environment-variables), set the following values before building and deploying. Use separate test credentials and a separate database for previews.

| Name | Value |
| --- | --- |
| `RESEND_API_KEY` | Server-side sending key, stored as a secret |
| `RESEND_FROM_EMAIL` | Bare sender address on the verified domain |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side key for the same project as `NEXT_PUBLIC_SUPABASE_URL`, stored as a secret |

4. Rebuild the website. With any setting missing, the mobile dialog offers a prefilled draft in the user's email app and a copyable link. With all three present, it offers the inline email form. Keep API keys out of client bundles and logs.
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

Void currently handles its card-free trial in Supabase. Stripe cannot see that trial. A future Void reminder could notify the owner once about a day before sync will pause, only for an unpaid team that has used its ten free messages and still has multiple active senders. Recheck the team's eligibility before sending. Explain that there is no automatic charge. Use the public billing page without a token. This reminder is not part of the download form.
