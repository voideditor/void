See the [website](https://voideditor.com) and [blog](https://voideditor.com/blogs/spec-driven-development) for details.

Looking for the original Void editor? Visit the [legacy site](https://legacy.voideditor.com) or browse
[its repository](https://github.com/voideditor/void-legacy). The [legacy tag](https://github.com/voideditor/void/tree/legacy)
preserves the last editor commit on this repository’s main branch.


<details>
  
# Void

A desktop app for chats with coding agents, each working in its own git worktree. Write what you want as a spec, an item a
line, and the agent works through it, showing under each item what it did and what it needs from you.

[Download for Mac](https://github.com/voideditor/void/releases/latest/download/Void-arm64.dmg) (Apple silicon) ·
[Intel](https://github.com/voideditor/void/releases/latest/download/Void-x64.dmg) · [voideditor.com](https://voideditor.com)

Its worktrees are made by copy-on-write cloning your checkout instead of writing out every file: the new worktree comes with
your `node_modules`, `.env` and build caches, in a fraction of the time and disk of `git worktree add` (on a 100k-file repo,
4.4 s and 95 MB instead of 12.2 s and 1.9 GB).

| Path | What it is |
|---|---|
| [`packages/cow-worktree`](packages/cow-worktree) | The core, in Python: `create_worktree()`, the `cow-worktree` CLI, a Claude Code hook adapter, tests and benchmarks. Its [README](packages/cow-worktree/README.md) explains how it works and its caveats. |
| [`apps/site`](apps/site) | voideditor.com (Next.js): the app's screenshots and its download. |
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
VoidScript organization), with what people share with their team and enterprise inquiries from the site. Supabase
stores project memories, shared sessions and requests to message a teammate’s chat, including pending and declined
requests. A shared session’s title, branch, pull request and chats are visible to the team. Chats include what the
agents did (tool calls with their output cut short), so they can quote code. See [Sharing](#sharing-supabase). A project's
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
| `teammate_messages` | How to handle messages to this account’s shared chats across all teams and devices (`ask` by default, or `immediate`) |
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

Each account starts with a team. Use **Settings › Team** or **Invite people…** in the sidebar’s team switcher
to copy the invite link (`https://voideditor.com/join/<token>`). Private sessions stay off the team.

Open a teammate’s shared session from the board or sidebar, choose **Main agent** or an agent tab and send up to
16,000 characters of text. The message goes to that chat on the computer running the session. If that computer
is offline, the request waits until the owner has Void open and signed in there. Your own sessions on another
computer remain read-only. For legacy drafts, the owner needs to start the task before teammates can message it.

The board preloads the eight most recently updated teammate sessions in memory. Focusing or hovering
over another session starts loading it. A new selection replaces the current view once its transcript is ready.
Void discards cached transcripts when you switch teams, sign out or lose access to the session.

For a disconnected GitHub project, click **Default location** to clone or reconnect it there. The arrow beside it offers
**Folder already exists** (E) to connect an existing checkout and **Clone inside a folder** (O) to choose
the parent folder for a new checkout. Set folder defaults in **Settings › New projects** and choose
**New worktree mode** in **Settings › Toggles**.

Under **Settings › Team**, each team lists its projects. Open a project’s settings to manage environment
variables. Shared variables belong to that team’s project. Any member can update or remove them, and
they remain when a member leaves. **Delete project** in a project’s ⋯ menu permanently deletes the team’s
shared project data. The local folder stays on disk.

**Settings › Team › Teammate messages** applies to all your teams and devices.

- **Ask** is the default. An orange dot marks the task and chat on the session’s computer. Each request waits at
  the end of its chat. **Accept** sends it to the agent. **Decline** leaves the message visible to everyone in
  the shared chat with a **Declined** label. The agent never receives it. Use **Chat requests** in the sidebar
  to cycle through chats with pending requests across teams.
- **Accept** lets teammates start a turn or steer a running agent without your review. Earlier requests
  still need a decision. The agent uses your model and the chat’s permissions on your computer. With **Full access**,
  a teammate’s prompt can cause the agent to edit files or run commands without asking you.

Only the sender and session owner can see a pending request. The owner can copy the text. While it’s pending, the
sender can **Revoke** it to move the text to the top of their draft in that chat. This clears the request text
on the server. There’s no editing in place. If the owner already accepted or declined the message, that decision
stands. Hover over a sender’s initials to see their full name. **Delivered** means the computer saved the message
or queued it for the running agent. A [team send](docs/team-billing.md#free-team-sync) counts when the server
saves the request, including requests later declined or revoked.

The sidebar’s team switcher chooses which sessions to show and where to share new ones. The app saves that choice
in `team.json` in its data folder. Apply the Supabase migrations in order through
[chat request revocation](supabase/migrations/20261218094131_chat_request_revoke.sql). The session owner’s app
writes the transcript. Teammates submit requests through `send_chat_message` and withdraw them through
`revoke_chat_message`. Requests made before that migration retain their original visibility on decline.

| Table | What |
|---|---|
| `orgs`, `org_members`, `org_invites` | Each team, its members (owner or member) and its invite link’s token |
| `projects` | A repository a team works on (`github.com/owner/name`), added when someone first shares a session or creates a PR reviewer |
| `tasks`, `task_chats` | The shared session, its computer (`device_id`) and its chats. Each chat has a `conversation_id` so a reset can invalidate earlier requests. |
| `chat_inbox` | The request text, sender, owner, team, destination chat, conversation and device, delivery preference at send time and status. |
| `messages` | Shared transcript with tool output shortened and files omitted. `sender_id` identifies the person who sent a message, `inbox_id` links a teammate’s message to its request and `is_app` marks app-generated messages. Older and signed-out messages may have no recorded sender. |
| `pr_bots`, `pr_bot_runs` | A project's PR reviewers (name, color, system prompt, who last changed it), and each one's verdict on a pull request's commit (summary, comment, tokens used); not the diff, though a comment can quote it |

### Project memories

In **Settings → Toggles**, **Automatic memories** defaults to **Save** and **Memory model** defaults to
**Session model** (the shared task’s model). These defaults apply on this device.
In **Project settings → Memories**, you can override either choice for your account on this team project. Choose
**Use global** to follow that default again. **Don’t save** stops future extraction on this device wherever
that setting applies. You, your teammates and project agents can still read existing memories.

You or the Main agent can mark the **whole shared task** Done. Void then waits for a successful final reply,
all agents to finish and any pending questions to be resolved. Finishing a reply or an individual Spec
item alone won’t trigger extraction. After the task syncs, one background model call can create or revise
up to five distinct memories. This uses model quota even if the model finds nothing worth saving.

The model receives recent user discussion and the visible outcome of the main task, including completed
Spec items, plus earlier memories from that task when applicable. Void skips private tasks, tool output,
attachments and side chats. Keep secrets out of shared tasks. Void skips duplicate names and identical
content. A later completion can revise a matching topic from the same task or add a new one.
Unsharing or archiving the task removes its memories from the team project.

On a team project’s board or sidebar row, open **⋯ → Project settings → Memories → View memories**.
This opens the project's memories folder in your file manager: a folder for each teammate, their agents'
memories in it, one file each (its name, author, origin and last update, then the memory), and a README.
Each person changes only their own; everyone on the team reads all. Void refreshes the folder from Supabase
and overwrites local edits. The same repository in another team has a separate collection.

Project agents get a short index of recent names and authors. Their memory tools are read-only.
They can use `list_memories` and `read_memory` to read more. Only the background extractor writes memories.
Void omits memory tool inputs and outputs from shared transcripts. Ordinary messages may still quote memories.

The [schema migration](supabase/migrations/20261217075158_project_memories.sql) adds `memories` to
Supabase Realtime. The [write policies](supabase/migrations/20261217080946_automatic_project_memories.sql)
require a shared task belonging to the author and a `memory_preferences` row for that account and project.
Void creates the row on first eligible use. Apply the
[multiple memories migration](supabase/migrations/20261218102647_multiple_project_memories.sql)
before releasing the desktop update so a single task can contribute several topics.
The desktop app syncs project memories on first use, then
refreshes them on changes and reconnects. Local files live under the app's data folder in
`memories/<account>/<org>/<project>/`. Void clears active copies when you switch teams or sign out.

After building the desktop app, run
`node apps/desktop/e2e/run.js memory-cloud memory-tools memory-extraction memory-dialog`.

#### Skills

A team project's skills say how to do something in it (review its UI, write its release notes), and every
agent of the project gets them: their list in its system prompt, and `read_skill` to read one. Unlike memories,
every member reads, adds, changes and deletes them, in **Project settings → Skills**. A change is saved from the
version read, so a teammate's newer change is never overwritten. Local copies live under the app's data folder in
`skills/<account>/<org>/<project>/<name>/SKILL.md` (as Claude Code keeps skills; **View skills** opens it), and
Void overwrites local edits.

Apply [the skills migration](supabase/migrations/20261220010000_project_skills.sql) before releasing the
desktop update: it adds the `skills` table, its policies and Realtime. Until it's applied, Project settings says
the team's server doesn't keep skills yet and agents get none. Apply that one file (the project's SQL editor, or
`psql` against the database): if earlier migrations were run in the SQL editor, `supabase db push` doesn't know
they were and would run them again. The [database checks](supabase/tests/project_skills.sql) then run in a
transaction that rolls back every test row. The desktop checks are
`node apps/desktop/e2e/run.js skills skills-cloud`.
The [database checks](supabase/tests/project_memories.sql) use two existing account IDs inside a transaction
that rolls back all test rows.

### Enterprise inquiries (Supabase)

The site's enterprise page (`https://voideditor.com/enterprise`, `apps/site/app/enterprise`) has a contact form: a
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
(`https://voideditor.com`) and the redirect URLs `http://127.0.0.1:*/auth/callback`, `https://voideditor.com/login`,
`https://voideditor.com/billing` and `https://voideditor.com/join/**`.
Sign In / Providers › Google, the OAuth client "Dispatch (Supabase sign-in)" of the Google Cloud project "App - Dispatch"
(useglass.ai), its redirect Supabase's `…/auth/v1/callback`; Sign In / Providers › GitHub, the GitHub OAuth app "Void"
(voideditor), its callback Supabase's `…/auth/v1/callback`; Sign In / Providers › User Signups, Allow manual linking on,
so Connect GitHub can link a person's GitHub account, which PR reviewers go by;
Emails › Templates, Confirm sign up and Reset password showing
the code (`{{ .Token }}`); Emails › SMTP Settings, Resend's `smtp.resend.com`, sending from `auth@voideditor.com`
(voideditor.com verified in Resend, its DKIM, SPF and DMARC records in Vercel's DNS).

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
pnpm site       # voideditor.com's dev server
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

The website and desktop updater use the [latest stable release](https://github.com/voideditor/void/releases/latest).
Push a version bump in `apps/desktop/package.json` to `main` to start the [Release workflow](.github/workflows/release.yml).
CI tags that commit before building and verifies the tag again before publishing. If a build fails, retry the original
run. If the fix requires a new commit, bump the version again. CI never moves an existing tag.
To test packaging without creating a tag or publishing, run it manually with **Publish the release** unchecked.

CI builds Apple silicon, Intel and universal Mac disk images, a Windows installer for both architectures,
and Linux AppImages and Debian packages for x64 and ARM64. It smoke-tests the packaged apps and checks all
17 release files, including the updater manifests, Mac ZIPs and blockmaps, before publishing.

Mac publishing requires a Developer ID certificate (`CERTIFICATE_OSX_P12_DATA` in base64 and
`CERTIFICATE_OSX_P12_PASSWORD`) and working Apple notarization credentials (`CERTIFICATE_OSX_ID`,
`CERTIFICATE_OSX_APP_PASSWORD` and `CERTIFICATE_OSX_TEAM_ID`). CI verifies the team signature and stapled ticket.
Windows uses Azure Artifact Signing through the repository's `release` environment. Its federated identity
must trust that environment. Configure `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `ARTIFACT_SIGNING_ACCOUNT`,
`ARTIFACT_SIGNING_ENDPOINT` and `ARTIFACT_SIGNING_PROFILE` for the signing job.

For a local build, run `pnpm --filter @void/desktop dist`. The files appear in `apps/desktop/release`.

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
