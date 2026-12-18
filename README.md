See the [website](https://void-dispatch.com) and [blog](https://void-dispatch.com/blogs/swarm-driven-development) for details.


<details>
  
# Void

A desktop app for chats with coding agents, each working in its own git worktree. Write what you want as a spec, an item a
line, and the agent works through it, showing under each item what it did and what it needs from you.

[Download for Mac](https://github.com/andrewpareles/void/releases/latest/download/Void-arm64.dmg) (Apple silicon) ·
[Intel](https://github.com/andrewpareles/void/releases/latest/download/Void-x64.dmg) · [void-dispatch.com](https://void-dispatch.com)

Its worktrees are made by copy-on-write cloning your checkout instead of writing out every file: the new worktree comes with
your `node_modules`, `.env` and build caches, in a fraction of the time and disk of `git worktree add` (on a 100k-file repo,
4.4 s and 95 MB instead of 12.2 s and 1.9 GB).

| Path | What it is |
|---|---|
| [`packages/cow-worktree`](packages/cow-worktree) | The core, in Python: `create_worktree()`, the `cow-worktree` CLI, a Claude Code hook adapter, tests and benchmarks. Its [README](packages/cow-worktree/README.md) explains how it works and its caveats. |
| [`apps/site`](apps/site) | void-dispatch.com (Next.js): the app's screenshots and its download. |
| [`apps/website`](apps/website) | Demo site (Vite, React, TypeScript) that replays measured benchmark runs as a race against `git worktree add`. |
| [`apps/desktop`](apps/desktop) | Electron app (React renderer): a sidebar of projects, each with a folder (a git repository) or none, and their folders' worktrees; a worktree's chats are tabs over the chat, with the chats Claude Code, Codex, OpenCode, Cursor and Copilot had in it (to read). A chat started on "New worktree" creates one with `cow-worktree`. A chat in a project without a folder has no folder: no files, commands or terminal. No project is a project as any other, its own repository in the app's data folder; any task gets more agents from its +. The project picker suggests repos you've used with Claude Code, Codex or OpenCode. Chats reply through the Vercel AI SDK from any provider in [models.dev](https://models.dev)'s catalog, connected as OpenCode connects them: an API key, or for Amazon Bedrock an AWS profile (SSO included) or access keys, for Google Vertex AI Google Cloud credentials, for Azure the Azure CLI's Entra ID; keys in the environment, Ollama, LM Studio and vLLM running locally, and any OpenAI-compatible API work too. Secrets are encrypted with Electron `safeStorage`. The model works as an agent in the chat's worktree: it reads and edits files, runs shell commands and background tasks, uses the terminal (`node-pty` + xterm.js) and browser panels beside the chat, starts subagents, and reads your other chats. Commands and file changes ask first, unless Settings says not to. A Changes panel shows a worktree's uncommitted diff (`react-diff-view`). Projects and chats are saved as JSON in the OS app-data folder (`~/Library/Application Support/dispatch` on macOS). |

## Dictation

On Apple silicon Macs running macOS 26 or later, click the waveform beside Send or press **⌥V** or **⌃⇧D**
to dictate a task, chat reply or spec item. The latest word appears in gray while the recognizer revises it.
Click Send to stop and send immediately, including the gray word. Click the waveform again or press Enter to
let dictation finish and keep the text for editing. Press Escape to restore the original text and selection.

Void asks for microphone access on first use. macOS may need to download its speech model for your system language.
Apple’s SpeechAnalyzer runs on your Mac. Void doesn’t store or upload the audio. Dictated text follows the same
draft, sending and sharing rules as typed text. If access was denied, enable Void under System Settings › Privacy &
Security › Microphone and reopen the app.

Building the helper from source or packaging the Mac app requires the macOS 26 SDK or later.
Run `node apps/desktop/e2e/dictation.js` after building for the simulated microphone checks.

## How a spec works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/spec-model-dark.png">
  <img alt="How a spec works: each item's buttons and states; what the agent can put under an item, on any number of items at once; your responses going into its followups, which show while it's open; Revoke and Unrevoke" src="docs/spec-model.png" width="720">
</picture>

## What Void keeps about its users

Two places: usage data in PostHog (project 786865, US Cloud), and accounts in Supabase (the `void` project, in the
VoidScript organization), with what people share with their org (and, from the site, enterprise inquiries: Enterprise
inquiries, below). Nothing a person types, no file's name or contents, no
path and no project, repository, branch or chat name goes to either, except for project memories (below) and a task they share with their org (its eye
open, as new tasks start): its title, branch, pull request and chats go to Supabase, for their org to read (Sharing,
below); its chats include what its agents did (tool calls, their output cut short), so they can quote code. A project's
PR reviewers send each pull request's diff to Claude on Amazon Bedrock, as void-swarm, and keep what they said, which can
quote it too, but not the diff (PR Reviewers, below). Model keys and MCP servers' settings stay on the computer, encrypted
with Electron's `safeStorage`.

### Usage data (PostHog)

Sent by the packaged desktop app's main process (`apps/desktop/src/main/analytics.ts`). Signed in, events go by the
account's ID (`auth.users.id`) to its PostHog person, which has the account's email; the first time an account signs in on
an install, what the install sent before is merged into that person. Signed out, events go by a random ID made for the
install the first time it runs (kept in `analytics.json` in the app's data folder), with no person of their own. Sent
unless Settings › Toggles › Analytics is set to Don’t share, and never by builds run from source, the smoke test or
the e2e tests (`VOID_ANALYTICS=1` makes a run send, to `VOID_ANALYTICS_HOST` if it's given; `e2e/analytics.js` uses a
stand-in server). Every event also has `$app_version`, `$os`, `$os_version` and `arch`; none says what was typed, a name
given or a path.

| Event | Properties | When |
|---|---|---|
| `$identify` | `$set`: `email`; `$anon_distinct_id`, the install's ID, the first time on the install | Before a run's first event with an account signed in |
| `app_opened` | `first_open` | The app opens (`first_open`: a new install that's never been used) |
| `welcome_completed` | none | Getting started is done, the first time on the install |
| `provider_connected` | `provider` (its ID, or `custom` for one the user named), `method` | A model provider is connected in Settings |
| `project_added` | `how`: `existing_folder` or `new_project` | A project is added, or made |
| `chat_created` | `mode`: `spec` or `chat`; `new_worktree`, `with_files` | A chat is started |
| `message_sent` | `mode`; `kind`: `item`, `reply`, `message`, `revoke`, `unrevoke`, `done`, `undone` or `keep_going`; `with_files` | A message is sent to a chat or a spec |
| `reply_finished` | `provider`; `model` (only for models the app lists; none for local or custom ones); `outcome`: `done`, `stopped` or `error`; `steps`; `seconds` | An agent's reply ends |
| `branch_started` | none | An agent hands a part of its task to a subagent in a branch of its own |
| `pane_opened` | `pane`: `changes`, `files`, `terminal`, `browser`, `pull_request`, `ci` or `side_chat` | A pane, or a side chat, is chosen from a new tab |

The site (`apps/site/instrumentation-client.ts`, on the deployed site only) sends, through its own `/ingest`
(`next.config.ts`), what PostHog's script captures by itself: pageviews; page leaves, with the time on the page and how
far it was scrolled; clicks, form submits and changed fields (never what's typed in one); rage clicks; web vitals; and
heatmaps (where the pointer moves and clicks, and how far pages are scrolled). Plus `download_clicked` (with `file`, the
app's file it downloads, when it's one) and `github_clicked`. Each of the site's events has the visitor's location
(down to the city and postal code), looked up from their IP, which PostHog hasn't kept since December 12, 2026 (the
project discards IPs); events from before then still have it.

See [Database security and usage limits](docs/database-security.md) for quotas, retry behavior, and the review budget.

### Accounts (Supabase)

The desktop app asks everyone to sign in before it opens (getting started, `apps/desktop/src/renderer/welcome/Welcome.tsx`):
1. **A Void account**: Sign up or Log in, either with Google or with an email and a password. A new account's email
   is confirmed with a 6-digit code emailed to it, as is choosing a new password once it's forgotten.
2. **GitHub**, as the app signs in to it (the GitHub CLI).
3. **AI connections**, where the app has them (the Plugins page's step, `apps/desktop/src/renderer/plugins/ConnectStep.tsx`):
   MCP servers brought over from the person's other apps. They stay on the computer; that the step's done, and then that
   getting started is, are kept in `getting-started.json`.

Whether the app shares analytics (Settings › Toggles › Analytics, Share unless it's set to Don’t share) is kept on the
profile as `analytics_enabled`.

The main process signs in (`apps/desktop/src/main/account.ts`, `@supabase/supabase-js` with the project's publishable key)
and keeps the session in `account.json` in the app's data folder, encrypted with `safeStorage`. Google's sign-in opens in the
browser and comes back to a page the app serves for it on this computer, `http://127.0.0.1:<a port of the moment>/auth/callback`
(a link of the app's own, `void-desktop://`, would reach only the packaged app: run from source, macOS never hands it over).
Settings › Account shows the account's email and signs out of it. The e2e tests never reach Supabase: with `--mock-ai` the account is a stand-in
kept in `fake-account.json` (any password but `wrong`, the code `123456`), signed in already where the seeded data has been
used before.

The tables are made by [`supabase/migrations/20261207000000_accounts.sql`](supabase/migrations/20261207000000_accounts.sql)
(run it in the project's SQL editor, or with the Supabase CLI's `supabase db push`). Supabase Auth keeps the sign-in itself:
the email, a password's hash or the Google identity, and when each person signed in. Row level security lets each person
read and change only their own rows, and only the columns the migration grants.

`profiles`, one per account:

| Column | What |
|---|---|
| `id` | The account (`auth.users.id`) |
| `email` | The account's email, as Supabase Auth has it (kept by a trigger, not written by the app) |
| `github_login`, `github_id` | The GitHub account linked by Connect GitHub (asked for where the app uses GitHub, or Settings › Account › GitHub: its Supabase Auth identity), copied there by `link_github()`; PR reviewers go by it |
| `analytics_enabled` | Whether the person shares analytics: Settings › Toggles › Analytics |
| `created_at`, `updated_at` | |

`devices`, one per computer each person signs in on (added, or seen again, by `device_seen()` as the app opens):

| Column | What |
|---|---|
| `id`, `user_id` | The row, and whose computer it is |
| `install_id` | The app's random ID for the install: the one its usage data goes by |
| `platform`, `arch`, `os_version` | The computer: `darwin`, `arm64`, `27.2` |
| `app_version` | The app's version, as it last opened |
| `first_seen`, `last_seen` | |

### Sharing (Supabase)

Everyone has an org of their own, made with their account; Settings › Share with friends gives its invite link
(`https://void-dispatch.com/join/<token>`, the site's join page), which joins whoever opens it to that org. The sidebar's
org switcher picks the org whose shared tasks the Kanban shows, and where tasks shared from then on go. The tables are
made by [`supabase/migrations/20261209000000_orgs_tasks_bots.sql`](supabase/migrations/20261209000000_orgs_tasks_bots.sql);
row level security lets an org's members read its rows, and only a task's creator change it:

| Table | What |
|---|---|
| `orgs`, `org_members`, `org_invites` | Each org, its members (owner or member), and its invite link's token |
| `projects` | A repository an org works on (`github.com/owner/name`), made as a task there is first shared or a PR reviewer made |
| `tasks`, `task_chats`, `messages` | A shared task (its title, state on the Kanban, branch, pull request, and the computer it's on), its Spec Manager and Agent chats, and their messages (tool output cut short, files left out), written as they change, a reply as it comes; crossing a task's eye takes them down |
| `pr_bots`, `pr_bot_runs` | A project's PR reviewers (name, color, system prompt, who last changed it), and each one's verdict on a pull request's commit (summary, comment, tokens used); not the diff, though a comment can quote it |

The app keeps the org picked in `org.json` in its data folder (`apps/desktop/src/main/cloud.ts`).

### Project memories

Open **⋯ → Project settings** on a team project's board or sidebar row. **View memories** opens the folder containing
`Project memories.txt` in your file manager. The file lists each memory, its author and its last update.
Anyone with access to the project in that org can read those memories. The same repository in another
org has a separate collection. Void refreshes the file from Supabase and overwrites local edits.

**Automatic memories** starts off for each person and project. Turn it on to let your configured model
extract a reusable fact when you finish a shared task. This can use model quota. Void sends recent user
discussion and the visible outcome of the main task, including completed Spec items, plus that task's earlier memory when applicable.
It skips private tasks, tool output, attachments and side chats. Keep secrets out of shared tasks.

Each task can contribute one memory. Void skips duplicate names or identical content. A later completion
can revise the same task's memory on the same topic. Removing a task from the shared board by unsharing
or archiving it removes its memory too. Turning
automatic creation off leaves existing memories available to the team.

Project agents get a short index of recent names and authors. They can use `list_memories` and
`read_memory` to read more. Void omits memory tool inputs and outputs from shared transcripts.
Ordinary messages may still quote memories.

The [schema migration](supabase/migrations/20261217075158_project_memories.sql) adds `memories` to
Supabase Realtime and stores individual opt-ins in `memory_preferences`. The
[write policies](supabase/migrations/20261217080946_automatic_project_memories.sql) require opt-in and
a shared task belonging to the author. The desktop app syncs project memories on first use, then
refreshes them on changes and reconnects. Local files live under the app's data folder in
`memories/<account>/<org>/<project>/`. Void clears active copies when you switch teams or sign out.

After building the desktop app, run
`node apps/desktop/e2e/run.js memory-cloud memory-tools memory-extraction memory-dialog`.
The [database checks](supabase/tests/project_memories.sql) use two existing account IDs inside a transaction
that rolls back all test rows.

### Enterprise inquiries (Supabase)

The site's enterprise page (`https://void-dispatch.com/enterprise`, `apps/site/app/enterprise`) has a contact form: a
name, a work email, a role, and why they're interested, if they say. Each one sent is a row in `enterprise_inquiries`, made by
[`supabase/migrations/20261211000000_enterprise_inquiries.sql`](supabase/migrations/20261211000000_enterprise_inquiries.sql).
Anyone can add one, signed in or not, but only through `send_enterprise_inquiry()`, which trims what's sent, keeps the email
in lowercase, adds nothing for the same email again within the minute, and takes at most 60 in 10 minutes and 250 per UTC day. Nobody reads
them through the Data API. They're read in Supabase's dashboard (Table Editor › `enterprise_inquiries`).

### PR Reviewers (AWS)

A project's PR reviewers review the pull requests its org's members open there, as the void-swarm GitHub App: GitHub's
webhook reaches a Lambda function URL, which queues a run of each bot (SQS); a worker asks Claude on Amazon Bedrock with the
bot's prompt and the pull request's diff, then sets the bot's check on the commit and, on a fail, comments (`[red-bot]: …`).
The database also keeps a separate reservation ledger for rate limits. A pull request's author counts as a member only by the GitHub account linked to their Void
account (signed in to GitHub through Supabase Auth, never what the app says it is), and a bot runs only where its project's
creator and its last editor can both read the repository on GitHub; each account has a daily limit of runs. The stack is
[`apps/bots`](apps/bots) (CDK), in us-east-1; its README says how it's deployed and set up.

The project's settings, in Supabase's dashboard: Authentication › URL Configuration has the site URL
(`https://void-dispatch.com`) and the redirect URLs, `http://127.0.0.1:*/auth/callback` and the join page,
`https://void-dispatch.com/join/**`;
Sign In / Providers › Google, the OAuth client "Dispatch (Supabase sign-in)" of the Google Cloud project "App - Dispatch"
(useglass.ai), its redirect Supabase's `…/auth/v1/callback`; Sign In / Providers › GitHub, the GitHub OAuth app "Void"
(voideditor), its callback Supabase's `…/auth/v1/callback`; Sign In / Providers › User Signups, Allow manual linking on,
so Connect GitHub can link a person's GitHub account, which PR reviewers go by;
Emails › Templates, Confirm sign up and Reset password showing
the code (`{{ .Token }}`); Emails › SMTP Settings, Resend's `smtp.resend.com`, sending from `auth@void-dispatch.com`
(void-dispatch.com verified in Resend, its DKIM, SPF and DMARC records in Vercel's DNS).

## Setup

You need Node 20.19+, pnpm 9 and Python 3.9+. The copy-on-write path needs a filesystem that
clones (APFS; btrfs or XFS; ReFS or a Dev Drive); elsewhere the tool does a normal checkout.

```bash
pnpm install
```

## Commands

Run these from the repo root:

```bash
pnpm dev        # website dev server
pnpm desktop    # build and open the Electron app
pnpm test       # the Python core's tests
pnpm e2e        # build the desktop app and run its end-to-end tests (apps/desktop/e2e)
pnpm build      # build the websites (apps/site, apps/website) and the desktop app
pnpm site       # void-dispatch.com's dev server
pnpm typecheck
```

`pnpm e2e tasks prs` runs just those tests. Each drives the app hidden with `--mock-ai`, against
scratch repos and data in the temp dir, with a fake `gh`, so nothing reaches a provider or GitHub.

`pnpm --filter @void/desktop smoke` loads the desktop app without showing a window.
It checks that the UI rendered, saves a screenshot to the temp dir, and exits non-zero on failure.
Set `VOID_DATA_DIR` to point the app at a scratch data folder instead of your real one.
Pass `--mock-ai` (e.g. `electron . --hidden --mock-ai` in `apps/desktop`) to get replies from the AI SDK's mock model
and keep API keys out of the system keychain, so nothing calls a provider or raises a Keychain prompt.
With it, a message like `/tool read_file {"path":"README.md"}` makes the mock model call that tool, to try every tool for free.

## Releases

Bump `version` in `apps/desktop/package.json` and push to `main`: the Release workflow builds the Mac app, a `.dmg` for Apple
silicon and one for Intel, and publishes them as a GitHub release, which the download links above always point at. It's
signed and notarized as Void was, when the repository has Void's secrets: `CERTIFICATE_OSX_P12_DATA` (the Developer ID
certificate, base64) and `CERTIFICATE_OSX_P12_PASSWORD`, and `CERTIFICATE_OSX_ID`, `CERTIFICATE_OSX_APP_PASSWORD` and
`CERTIFICATE_OSX_TEAM_ID` (the Apple ID, app-specific password and team that notarize); without them it's signed ad hoc, and macOS opens it once it's
allowed in System Settings › Privacy & Security. `pnpm --filter @void/desktop dist` builds the same locally, into
`apps/desktop/release`.

## Updating the website's numbers

The race on the website replays `apps/website/src/data/medium.json` and `large.json`. Both are
written by the benchmark script. Regenerate them on a quiet machine, which takes about 15 minutes:

```bash
cd packages/cow-worktree
python3 bench/make_repo.py /tmp/cow-bench/medium
python3 bench/bench.py /tmp/cow-bench/medium --runs 3 --json ../../apps/website/src/data/medium.json
python3 bench/make_repo.py /tmp/cow-bench/large --tracked 100000 --ignored 150000
python3 bench/bench.py /tmp/cow-bench/large --runs 2 --json ../../apps/website/src/data/large.json
rm -rf /tmp/cow-bench
```

## Layout notes

- This is a pnpm workspace (`pnpm-workspace.yaml`) covering `apps/*` and `packages/*`.
- `packages/cow-worktree/package.json` exists only so `pnpm test` runs the Python tests.
- `.claude/launch.json` lets Claude Code start the website for previews.

</details>
