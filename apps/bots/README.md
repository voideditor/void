# Review bots

The runner behind a project's review bots. A project's bots are rows in Supabase (`pr_bots`), set up in the app and shared by
the project's org. Each reviews every pull request in the project's repository whose author is in that org (when the people
behind the bot can read the repository, and within limits: below), and answers on GitHub as the **void-swarm** GitHub
App: a check per bot on the pull request's commit (`red-bot · Tests`) and, when a bot fails it, that bot's comment, starting
`[red-bot]: `. Each review is a run in `pr_bot_runs`, with its verdict, feedback, tokens and credits, charged to the pull
request's author; the app shows them. No code or diff is kept.

```
GitHub (void-swarm) ─ webhook ─▶ webhook Lambda (function URL) ─ a message per run ─▶ SQS ─▶ worker Lambda ─▶ Claude on Bedrock
                                 reads the bots, adds the runs                         checks and comments on GitHub, saves the run
```

- `src/webhook.ts`: checks GitHub's signature (`X-Hub-Signature-256`); on a pull request opened, reopened, pushed to or made
  ready for review (not a draft), finds its author's Void account by their GitHub account (`profiles.github_id`), the
  projects with the repository in that account's orgs and their enabled bots (`pr_bots_for()`). Each of those bots whose
  people can read the repository gets, within the limits, a `queued` run for the commit (one per bot and commit), its check,
  in progress, and its run queued. It answers at once.
  - **Who may run a bot:** the people behind it, its project's creator and its last editor (`readers` from `pr_bots_for()`:
    their verified GitHub logins), each with read access to the repository or more, as GitHub has it (their permission on it,
    asked as the app: read, triage, write, maintain or admin). If one has no verified GitHub account, or GitHub answers none,
    doesn't know their login, or fails, the bot doesn't run. That's settled before anything's written: a bot that doesn't run
    leaves no run and no check.
  - **Limits**, against spending (`LIMITS`): 40 runs a day of the account charged, and 16 an hour of a pull request in a
    project, counted by when the runs were queued. A bot that would go over either gets no run. The bots left out are logged,
    without their prompts.
- `src/worker.ts`: a run at a time. Reads the pull request and its diff as the app's installation (a diff over 150,000
  characters is cut, with a note saying so), asks Claude (Bedrock's Converse API) for the bot's review with the bot's prompt,
  finishes the bot's check (success or failure) and, on a fail, comments; then saves the run. A run whose pull request has a
  newer commit, or is closed, or whose bot was turned off, is skipped. An error is tried again 30 seconds, then a minute,
  later; the third time, the run's errored (why is in its `error`, and the log) and its check finished as neutral, saying only
  that it couldn't review the pull request. What it posts (the check's title and summary, the comment) mentions no one and is
  no command to another bot: a zero width space follows each `@`, and comes before a `/` that starts a line. The run keeps the
  review as Claude wrote it.
- `src/github.ts` (GitHub's REST API, `@octokit/auth-app` for the installation's token, for the pull request's repository
  only), `src/bedrock.ts` (the model call, and a run's credits), `src/prompt.ts` (the prompt, the `finish_review` tool, check
  names and comments), `src/diff.ts`, `src/repo.ts` (a git remote as `projects.repo` has it: `github.com/owner/name`),
  `src/signature.ts`, `src/supabase.ts` (the service role's client and the runner's queries), `src/secrets.ts`.
- `infra/`: the AWS stack (CDK): the two functions, the queue and its dead-letter queue (after 3 tries), the secrets, Bedrock
  access for the worker, an alarm on the dead-letter queue, logs kept a month.
- `github-app-manifest.json`, and `scripts/create-github-app.ts`, which makes the app from it.

The model call doesn't force the tool (`toolChoice` `tool`), as Claude Sonnet 5.5 and the models after it refuse a forced
one: the system prompt asks for `finish_review`, the tool is strict, and a reply without the call is asked for it once more.
A run's credits are what its tokens cost at Claude Sonnet 5.5's list price ($2 a million in, $10 out), a credit a cent.

## Settings

The functions' environment, set by the stack:

| Variable | Function | What |
|---|---|---|
| `GITHUB_APP_SECRET` | both | The GitHub App's secret (ARN) |
| `SUPABASE_SECRET` | both | Supabase's secret (ARN) |
| `QUEUE_URL` | both | The queue of runs |
| `MODEL_ID` | worker | The model, or its inference profile: the context's `modelId`, by default `global.anthropic.claude-sonnet-5-5` |
| `BEDROCK_REGION` | worker | Bedrock's region: the stack's, or the context's `bedrockRegion` |

The secrets, made empty by the stack and set once it's up (a deploy after that leaves them as they are):

| Secret | Its JSON |
|---|---|
| `dispatch-bots/github-app` | `{"appId": "…", "privateKey": "-----BEGIN RSA PRIVATE KEY-----\n…", "webhookSecret": "…"}` |
| `dispatch-bots/supabase` | `{"url": "https://mehuvnuwnhrvuirpuipr.supabase.co", "serviceRoleKey": "…"}` |

## Setting it up, once

You need AWS credentials for the account (the AWS CLI's), and the Supabase migration applied
(`supabase/migrations/20261209000000_orgs_tasks_bots.sql`).

1. **Claude in Bedrock.** In the region you'll deploy to, open Bedrock's model catalog, pick Claude Sonnet 5.5, fill in
   Anthropic's use case form if it asks, and try the model once in the playground: that turns it on for the account (the
   worker's role can't). Check its inference profile is there:
   `aws bedrock list-inference-profiles --query "inferenceProfileSummaries[].inferenceProfileId" | grep claude-sonnet-5-5`
   (or `aws bedrock list-foundation-models --by-provider anthropic` for the model's own id). Another model or profile goes in
   with `-c modelId=…` in step 2.
2. **Deploy.**
   ```bash
   pnpm install
   cd apps/bots/infra
   npx cdk bootstrap   # once for the account and region
   npx cdk deploy      # -c modelId=… -c alarmEmail=you@example.com -c workerConcurrency=…
   ```
   It prints `WebhookUrl` and the secrets' names. The worker reserves 10 of the account's Lambda concurrency, which has to leave
   10 unreserved: a new account's quota can be as low as 10, so ask for more (Service Quotas), or deploy with
   `-c workerConcurrency=0`.
3. **The GitHub App.** `pnpm --filter @void/bots create-app --webhook <WebhookUrl>` (and `--org <organization>` to make it
   an organization's). It opens GitHub to create void-swarm from the manifest (if the name's taken, change it there: checks and
   comments still say `red-bot`), then keeps the app's id, private key and webhook secret in `dispatch-bots/github-app`, and
   prints the link to install it. Made by hand instead: the manifest's permissions (pull requests: write, checks: write,
   contents: read, metadata: read) and event (pull request), the webhook URL `WebhookUrl` and a webhook secret; then generate
   a private key, and put the three in the secret as above.
4. **Supabase's key.** From Supabase's dashboard, Project Settings › API Keys, a secret key (or the legacy `service_role` key):
   ```bash
   aws secretsmanager put-secret-value --secret-id dispatch-bots/supabase \
     --secret-string '{"url":"https://mehuvnuwnhrvuirpuipr.supabase.co","serviceRoleKey":"…"}'
   ```
5. **Install void-swarm** on the repositories of the projects with bots. A pull request then gets the bots of its project if its
   author's Void account has their GitHub account on it (linked by the app's Connect GitHub, when a cloud reviewer asks) and is in the
   project's org, and the project's creator and each bot's last editor can read the repository on GitHub.

Deploying again (`npx cdk deploy`) updates the functions. A message that fails the worker every time ends in the dead-letter
queue, and the alarm goes off (emailed with `-c alarmEmail=…`): the worker's log says why.

## Checks

```bash
pnpm --filter @void/bots test        # node --test, with tsx; no network
pnpm --filter @void/bots typecheck
cd apps/bots/infra && npx cdk synth      # no AWS credentials needed
```
