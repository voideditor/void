# Void database security and usage limits

Audit of the Void production project in VoidScript, December 17, 2026 (Pacific time). The live changes cover Supabase. Desktop and site behavior below describes the updated source and takes effect on release. The AWS worker also needs a separate deployment.

## What protects the bill

I verified that [VoidScript’s Pro Spend Cap](https://supabase.com/dashboard/org/itjbdtkpucnrnvjlxsig/billing) is on. It covers metered disk size, egress, Realtime messages and peak connections, storage, monthly active users and other usage. Going over a covered allowance can cause service restrictions until the next billing cycle. Compute, provisioned extras, AWS Bedrock, Lambda, SMTP and other providers have separate costs. [Supabase cost controls](https://supabase.com/docs/guides/platform/cost-control)

A single account can still exhaust shared allowances. Reads have concurrency and timeout limits. There is no per-user monthly read or egress quota. Realtime permits public channels. Postgres Changes still enforces row policies for reads. High traffic or multiple accounts can still degrade availability. Track [organization usage](https://supabase.com/dashboard/org/itjbdtkpucnrnvjlxsig/usage), especially egress, disk and Realtime. Keep the spend cap enabled. For stricter per-user read budgets, meter traffic at a gateway and restrict direct API access to the same data. A limiter only on the website would miss desktop and direct API clients.

## Authentication

Values from the [Void Auth dashboard](https://supabase.com/dashboard/project/mehuvnuwnhrvuirpuipr/auth/rate-limits). Supabase uses replenishing buckets for IP limits. People sharing an IP share the allowance. A depleted bucket returns HTTP 429 until it refills. This does not ban or delete the account. [Endpoint definitions and burst behavior](https://supabase.com/docs/guides/auth/rate-limits)

| Operation | Scope | Limit |
|---|---|---|
| Sign-up, recovery, resend, magic link, OTP request and account updates | Per IP | 30 per 5 minutes |
| Verify OTP or magic link | Per IP | 30 per 5 minutes |
| Token endpoint including password login, refresh and PKCE exchange | Per IP | 150 per 5 minutes, burst of 30 |
| Auth emails across the project | All users combined | 30 per hour |
| Send another Auth email to the same user | Per user | At least 60 seconds apart |

The email cooldown can end while the project is still out of email capacity. Wait for capacity to return before requesting another code. Anonymous sign-ins, Web3 and SMS were inactive in the dashboard. CAPTCHA and leaked-password protection were off. The latter was left unchanged by request.

## Data API and database

| Resource | Scope | Limit | When it clears |
|---|---|---|---|
| Concurrent Data API operations, excluding HTTP DELETE | Per account across devices | 8 | When requests finish. Retry after 3 seconds |
| Concurrent unauthenticated operations, excluding HTTP DELETE | Shared across anonymous traffic | 4 | Same |
| Statement timeout | Signed in / anonymous | 4 seconds / 2 seconds | Slow statement cancelled. Shorten the query |
| Inserts and updates | Per account | 2,000 rows or 64 MiB per minute, whichever comes first | Next UTC minute |
| Inserts and updates | Per account | 12,000 rows or 512 MiB per hour | Next UTC hour |
| Positive growth in serialized row bytes | Per account / total across accounts | 128 MiB / 512 MiB per day | 00:00 UTC |
| New teams / new memberships | Per account | 10 / 50 per day | 00:00 UTC |
| New projects / devices / reviewer bots | Per account | 100 / 20 / 100 per day | 00:00 UTC |
| Contact form | Whole project | 60 accepted inquiries per rolling 10 minutes and 250 per UTC day | When a slot opens or the day resets |

The first quota reached applies. These are conservative launch settings. A chat can update many rows. One SQL statement affecting 100 rows counts as 100 writes. The meter includes authenticated writes through privileged functions, board reorders and upserts. Creating a team also makes a membership. An identical transcript replay still consumes write capacity. Daily growth counts positive change per statement, with no refund for later deletions. It measures logical data, excluding physical costs such as indexes, dead tuples and replication. Auth provisioning without an account JWT, the contact form, and service jobs have separate controls.

- **HTTP 429** rolls back the rejected database request. The response has code `PT429` and retry seconds in `details`. Previously successful requests remain saved. The updated desktop pauses this account’s background uploads, then retries automatically. If timing is missing it waits 60 seconds. A rate-limited startup retries, too. Local chats remain on disk. Background failures are logged without a visible sync banner. Older releases may retry every 1.5 seconds.
- **Unsharing** uses DELETE and can proceed during an upload cooldown. It still needs a successful read of current task IDs. If that read is throttled or the device is offline, the previous copy stays shared until takedown succeeds. Owner removal invalidates the previous invitation and removes membership even at the write limit.
- **HTTP 413** means the item or batch must be shortened or corrected. Waiting alone cannot fix it. The updated desktop defers the affected task for five minutes and keeps other uploads going. On restart, independent rows sync in batches of up to 400 or about 4 MiB. Position changes that need to commit together stay in one transaction. Exceptionally large reorders can still exceed a window.
- **Any other refusal** (HTTP 4xx, except an expired sign-in) means the server’s rules don’t allow the upload, so trying again won’t help until something changes. The desktop tries once more on its next round, then waits twice as long each time, up to an hour. Other sessions keep uploading. A memory kept on this computer under a name its author already uses in that project is refused the same way, and stays local. Through 0.2.79 it tried every 1.5 seconds.
- **Inquiries** with the same normalized email within one minute succeed without adding another row. Concurrent form submissions can receive a three-second retry. The updated site shows the validation or throttling message. The previous site may show a generic error.

### Payload ceilings

| Field | Ceiling |
|---|---|
| Message parts | 1 MiB of JSON array text, per message. Desktop targets 800 KiB and marks omitted trailing parts on the shared copy |
| Teammate chat request | 16,000 characters of plain text, with at least one non-whitespace character |
| Message ID / role | 256 / 64 bytes |
| Task or chat title / branch / PR URL | 16 KiB / 2 KiB / 4 KiB |
| Rank update | 1,000 entries and 512 KiB per call, 200 characters per rank |
| Project name / repository | 200 trimmed characters and 800 raw bytes / 1,024 bytes |
| Device platform or architecture / OS or app version | 128 / 256 bytes per field |
| Display name / team name | 100 trimmed characters each. Display names also have a 400-byte raw cap |
| PR bot | 60 trimmed characters and 240 raw bytes per name, 20,000 prompt characters, 16 KiB of trigger JSON. No cap per project beyond the daily quota above. Several can share a color |
| PR bot learning | 2,000 trimmed characters and 8 KiB, at most 100 per bot |
| PR bot review | 60,000 comment, 4,000 summary and 1,000 title characters, 2,048 per link |
| Memory | 120 name characters and 8,000 content characters per memory |
| Contact form | 200 name, 320 email, 200 role and 5,000 reason characters |

The [multiple memories migration](../supabase/migrations/20261218102647_multiple_project_memories.sql)
allows several memories per task. Names remain unique per author and project, ignoring case.
Since the [agent-written memories migration](../supabase/migrations/20261222055328_agent_written_memories.sql),
agents write memories as they work, as the signed-in member: the database accepts a new memory only as its author's own,
with no source task, on a project still on the team's list, and an edit only to the author's own memories. Revisions
match the version the agent read. The background extractor, its opt-in and `memory_preferences` are gone; rows it
wrote stay readable and editable by their author.

### Realtime

The [project settings](https://supabase.com/dashboard/project/mehuvnuwnhrvuirpuipr/realtime/settings) showed 10,000 concurrent clients, 2,500 events per second, 1,000 presence events per second and a 3,000 KB payload ceiling. These are project throughput limits, independent of included monthly usage. Connection or channel joins can be rejected. Throughput exhaustion can disconnect clients, which the SDK attempts to reconnect. [Realtime limits](https://supabase.com/docs/guides/realtime/limits)

### Teammate chat requests

The [teammate messages migration](../supabase/migrations/20261218084231_teammate_messages.sql) adds chat requests to shared sessions. `send_chat_message` takes the sender from the authenticated account and looks up the owner, team, device and current conversation from the shared chat. Only the sender and session owner can read a pending request. For requests sent after the [revoke migration](../supabase/migrations/20261218094131_chat_request_revoke.sql), teammates with access to the shared conversation can also read messages the owner explicitly declines. Earlier requests keep their original privacy. The server checks both team memberships and the destination again on `respond_chat_message`. [New profiles](../supabase/migrations/20261221001700_ask_before_teammate_messages.sql) default to **Ask** for incoming teammate messages. Existing profiles keep their saved preference. Automatic acceptance requires **Allow** both when the sender submits the request and when the owner’s app processes it. The same rule applies to teammates and their AI agents.

An agent can change its message while it’s still waiting. `replace_chat_message`, from the [edited requests migration](../supabase/migrations/20270101120000_edited_chat_requests.sql), locks the waiting request as `revoke_chat_message` does, sends the new one through `send_chat_message`, and only then revokes the old one. It’s one transaction, so the same membership, sharing, routing, metering and free message checks apply, and if any of them refuses, the old request stays as it was. The new request has its own ID, so accepting the old one fails instead of accepting words nobody read. It keeps the first request’s `created_at`, and records when it was edited (`edited_at`) and which request it was at first (`original_id`). Only the server writes those two columns. Each edit counts as a message. Apps from before this revoke, then send, which still works.

The desktop checks the sender’s [outgoing AI permission](../supabase/migrations/20261220121000_outgoing_agent_messages.sql) before each agent message to a teammate. It prompts unless the sender’s preference is **Allow** and can be read. [New profiles](../supabase/migrations/20261223223500_allow_outgoing_agent_messages_by_default.sql) default to **Allow**. Existing profiles keep their saved preference. Each user can update only their own preference. Messages between a user’s own chats skip both prompts.

Realtime tells the desktop when to check `chat_inbox`. On reconnect it also reads outstanding requests for this device. The desktop checks the local session and conversation before delivery and uses the request ID to detect a retry. Only the session owner writes the shared transcript. To attribute a new message to a teammate, the server verifies the sender and text against an accepted or delivered request for the session.

When a shared chat moves to another session in the app, its `task_chats` row moves too. The [move migration](../supabase/migrations/20261226030000_move_shared_chats.sql) allows that only between two sessions with the same creator, in the same team. The chat keeps its messages, and its requests move with it, so a teammate can still take one back and the owner can still accept it. If the other session is on a different computer, requests that are still waiting are closed. The desktop moves the chats first and then deletes the session they left, because deleting it first would delete their requests as well.

## PR bots that run in the app

The [local PR bots migration](../supabase/migrations/20261226120000_local_pr_bots.sql) lets a review run on the Mac of whoever’s session made the pull request, on their own AI account. A `pr_bots` row with a `trigger` is one of these. One without belongs to the old cloud runner, and `pr_bots_for` gives that runner only its own.

- **`pr_bot_learnings`** holds what a bot has learned. Every member of the team can read, add, change and delete them, on projects still on the team’s list.
- **`pr_bot_reviews`** holds one review per bot and commit. Adding the row claims the commit, so two Macs never both review it. A member can add a review only as themselves, and change or delete only their own. The team can read them all. No code or diff has a column of its own, but a review’s comment can quote some.

As with sessions, nothing is added or changed while team sharing is off, and one’s own rows can still be deleted. Both tables are metered and live.

### Commenting on a pull request, and its check

`POST /api/pr-bot-comment` on the site posts a review as Void’s GitHub App. The app can write to every repository it’s installed on, so the route comments only when all of these hold:

1. The review is the caller’s own, it passed or failed, and they’re still in the team. `pr_bot_comment_target` decides this, and only the service role can call it.
2. The caller’s GitHub account is verified (`profiles.github_id` with a matching Auth identity) and can write to that repository. The account’s numeric ID has to match too, as logins change hands.
3. The pull request is in the project’s repository.

Each installation token covers that one repository, with pull request and metadata access. A bot keeps one comment per pull request, which starts with a hidden marker. The route edits a comment only if this app made it, on that pull request, with that bot’s marker, because teammates can write `comment_id` themselves. Two calls at the same moment for a bot’s first comment on a pull request can still add two. Mentions and bot commands in the text are defused.

`POST /api/pr-bot-check` shows the review as a check on its commit, under the bot’s name, as it begins and as it ends. The first two conditions hold for it too, except that a review needs no verdict yet. How it stands is read from the review’s row, never from the request, and its token covers checks and metadata on that one repository. The reviewer’s own Mac writes that row, so a check says what their review said: it’s no proof against someone who can already write to the repository. Don’t rely on one as the only required check.

The site needs these variables, on the server only:

| Variable | Value |
|---|---|
| `VOID_GITHUB_APP_ID` | The GitHub App’s ID |
| `VOID_GITHUB_APP_PRIVATE_KEY` | Its private key (PEM). Line breaks can be written as `\n` |
| `SUPABASE_SERVICE_ROLE_KEY` | Already set for billing |

Without the first two, both routes answer 409, and the desktop posts the comment, and a commit status in place of the check, from the user’s own GitHub account.

## Paid pull request reviews

These limits are for the old cloud runner’s bots. Reviews that run in the app use their reviewer’s own AI account.

Each bot on a commit counts separately. Reservations persist across bot or team deletion. All reviewer windows roll.

| Stage | Limits | At capacity |
|---|---|---|
| Database queue admission, live | 40 runs per author per 24 hours, 16 per project and PR per hour, 40 total per 24 hours and 200 total per 31 days | No new run, check, or queued message for that bot. A later qualifying event can try again |
| Updated AWS worker | 2 Bedrock requests per run, 40 total per 24 hours and 200 total per 31 days including retries and correction turns | The worker skips the review with an explanation. A failed reservation cannot start a model call |
| Updated AWS request size | 224 KiB serialized request, 16,000 output tokens per response | Oversized requests are skipped |

One author can use all 40 daily slots. The webhook considers at most 64 candidate bots per event. The new worker checks current team and repository access before fetching the diff, reuses saved results on retries and disables SDK retries. Both Lambdas must be updated for all worker protections. Until then only the database queue budget is assured. The AWS session had expired at audit time. [Reviewer deployment and tests](../apps/bots/README.md)

## Team plan integration

Apply the migrations in order through `team_trial`, including `team_sync_limits`, `team_billing`, `team_creation_limit` and `billing_handoff`. Each account can have up to 20 teams it created, including the initial team, regardless of plan. Joining does not consume a slot. Deleting a team frees one. Existing teams above the cap remain accessible. The daily creation quota still applies.

The first send from a second person starts a single 168-hour trial for that team. Only successful inserts into the private send ledger can start the clock. A subscriber grant consumes the offer even if the subscription later ends. Time comes from PostgreSQL. Neither the desktop nor the browser can change the deadline. The trial and message ledger both stay in `void_private`.

After the week expires, free sync pauses for new messages once the team has sent ten across all tasks. Trial messages count toward ten. Solo senders are unlimited. The same team lock protects reservations and direct transcript writes. Retrying an accepted ID consumes no extra reservation. The desktop keeps the conversation local and catches up after upgrade.

The [billing service](team-billing.md) verifies the owner through Supabase Auth. Only its service role can run the billing RPCs. A verified subscription grants sync to the selected team. The server counts each team’s members separately and excludes the first member from billing. A team with one member cannot start checkout. On an active paid subscription, every addition requires the payer’s approval, including a second member. Pending join requests grant no membership. Stripe IDs, approval state, hashed billing credentials and retry records stay in `void_private`.

## Verification and maintenance

- All 14 production public tables had row security enabled. Anonymous clients had no direct table privileges. The only anonymous public RPC was the contact form. No public security-definer function was executable by anonymous or signed-in clients. The four [tables without policies](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy) are intentionally restricted to controlled functions or service access. The remaining warning concerned [leaked passwords](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).
- There are two schemas of ours. What the app or the site calls goes in `public`. Tables and functions only the database or our own server touches go in `void_private`, which must stay out of the API-exposed schemas. Don’t add a third.
- To rename something API requests use, make new requests wait while it happens, as [the move to `void_private`](../supabase/migrations/20261226010100_void_private.sql) did. Without that, the ones under way fail.
- Per-account counters store a UUID, scope, window start and totals. The reviewer ledger keeps run, account, project and PR identifiers and reservation times. Expired review entries are pruned when new work arrives.
- Test migrations against a disposable PostgreSQL 17 instance with the Supabase roles and synthetic accounts. Run the rollback checks in [supabase/tests](../supabase/tests), including both plan installation orders. Do not run the synthetic review identity tests against production. The local PostgREST checks covered normal RPCs, 413 and 429 responses, concurrent reads and DELETE during a throttle.
- Retain the Data API pre-request function when making future changes to the authenticator role. The hook cannot count read volume in read-only transactions. [Supabase API security](https://supabase.com/docs/guides/api/securing-your-api)
