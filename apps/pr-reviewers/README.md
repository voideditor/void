# PR reviewers

The runner behind a project's PR reviewers. They're rows in Supabase (`pr_bots`: the database, the AWS stack and its secrets
keep the names they were made with), set up in the app and shared by the project's org. Each reviews every pull request in the
project's repository whose author is in that org (when the people behind the reviewer can read the repository, and within
limits: below), and answers on GitHub as the **void-swarm** GitHub App: a check per reviewer on the pull request's commit, by
its name (`Tests`), and, when it fails it, its comment, starting `[Tests]: `. Each review is a run in `pr_bot_runs`, with its
verdict, feedback, tokens and credits, charged to the pull request's author; the app shows them. No code or diff is kept.

```
GitHub (void-swarm) ─ webhook ─▶ webhook Lambda (function URL) ─ a message per run ─▶ SQS ─▶ worker Lambda ─▶ Claude on Bedrock
                                 reads the reviewers, adds the runs                    checks and comments on GitHub, saves the run
```

- `src/webhook.ts`: checks GitHub's signature (`X-Hub-Signature-256`); on a pull request opened, reopened, pushed to or made
  ready for review (not a draft), finds its author's Void account by their GitHub account (`profiles.github_id`), the
  projects with the repository in that account's orgs and their enabled reviewers (`pr_bots_for()`). Each of those whose
  people can read the repository gets, within the limits, a `queued` run for the commit (one per reviewer and commit), its
  check, in progress, and its run queued. It answers at once.
  - **Access.** The runner considers up to 64 matching reviewers per delivery. The PR author, project creator and reviewer's editor
    must still belong to the team and have their GitHub identities linked. The webhook verifies that both the creator
    and the editor have read access or higher on GitHub and checks their numeric account IDs in case a login changed
    hands. The worker repeats these checks before fetching the diff.
  - **Queue limits.** The database allows 40 runs per PR author per 24 hours, 16 per PR in a project per hour, and
    40 across all teams per 24 hours and 200 per 31 days. Each reviewer counts separately. All windows roll from queue time. When full, further
    reviewers get no run or GitHub check. A later eligible event can run when slots open. Removing one cannot erase its
    reservations.
- `src/worker.ts`: a run at a time. Reads the pull request and its diff as the app's installation (a diff over 150,000
  characters is cut, with a note saying so), asks Claude (Bedrock's Converse API) for the reviewer's review with its prompt,
  saves the result before finishing the GitHub check and comments on failures. A retry after a GitHub outage reuses that
  saved result. Only one worker can claim a queued run. A worker can reclaim a stalled run after 11 minutes.
  Closed or superseded pull requests, disabled reviewers and lost access skip review. An error is retried after 30 seconds,
  then a minute. On the third failure the check finishes as neutral, saying only
  that it couldn't review the pull request. What it posts (the check's title and summary, the comment) mentions no one and is
  no command to a bot: a zero width space follows each `@`, and comes before a `/` that starts a line. The run keeps the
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

## Paid request limits

The worker calls `reserve_pr_review_call` before every Bedrock request. Reservations include retries, correction turns
and failed requests. Bedrock SDK retries are disabled. Each run gets up to two calls, with at most 40 requests across
all teams in a rolling 24 hours and 200 in a rolling 31 days. Each serialized request must fit in 224 KiB and each reply
is limited to 16,000 tokens. The database also declines calls for runs older than 24 hours, edited reviewers and
removed projects. A denied reservation or oversized request marks the run and its check skipped, with the reason. A database
error prevents the model call and follows the worker’s retry policy.

The reservations live in `private.pr_review_budget`. The next queue operation removes expired entries. Queue limits
include runs queued during the 31 days before migration that still exist. Paid request counting starts when the new
worker is deployed. Run credits record the successful review’s token usage. Check AWS billing for actual costs,
including failed attempts and other services. These request limits do not set an AWS billing ceiling.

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
| `void-bots/github-app` | `{"appId": "…", "privateKey": "-----BEGIN RSA PRIVATE KEY-----\n…", "webhookSecret": "…"}` |
| `void-bots/supabase` | `{"url": "https://mehuvnuwnhrvuirpuipr.supabase.co", "serviceRoleKey": "…"}` |

## Setting it up, once

The stack is named `VoidBots`. Deploying under a new stack name creates separate secrets and a new webhook URL.
If replacing an existing stack, populate both secrets before switching the GitHub App to the new URL.

Apply all Supabase migrations before deploying the worker and webhook. Confirm the service role alone can call
`pr_bots_for` and `reserve_pr_review_call`. You need AWS credentials for the account (the AWS CLI's).

1. **Claude in Bedrock.** In the region you'll deploy to, open Bedrock's model catalog, pick Claude Sonnet 5.5, fill in
   Anthropic's use case form if it asks, and try the model once in the playground: that turns it on for the account (the
   worker's role can't). Check its inference profile is there:
   `aws bedrock list-inference-profiles --query "inferenceProfileSummaries[].inferenceProfileId" | grep claude-sonnet-5-5`
   (or `aws bedrock list-foundation-models --by-provider anthropic` for the model's own id). Another model or profile goes in
   with `-c modelId=…` in step 2.
2. **Deploy.**
   ```bash
   pnpm install
   cd apps/pr-reviewers/infra
   npx cdk bootstrap   # once for the account and region
   npx cdk deploy      # -c modelId=… -c alarmEmail=you@example.com -c workerConcurrency=…
   ```
   It prints `WebhookUrl` and the secrets' names. The worker reserves 10 of the account's Lambda concurrency, which has to leave
   10 unreserved: a new account's quota can be as low as 10, so ask for more (Service Quotas), or deploy with
   `-c workerConcurrency=0`.
3. **The GitHub App.** `pnpm --filter @void/pr-reviewers create-app --webhook <WebhookUrl>` (and `--org <organization>` to make it
   an organization's). It opens GitHub to create void-swarm from the manifest (if the name's taken, change it there: checks and
   comments say the reviewers' names), then keeps the app's id, private key and webhook secret in `void-bots/github-app`, and
   prints the link to install it. Made by hand instead: the manifest's permissions (pull requests: write, checks: write,
   contents: read, metadata: read) and event (pull request), the webhook URL `WebhookUrl` and a webhook secret; then generate
   a private key, and put the three in the secret as above.
4. **Supabase's key.** From Supabase's dashboard, Project Settings › API Keys, a secret key (or the legacy `service_role` key):
   ```bash
   aws secretsmanager put-secret-value --secret-id void-bots/supabase \
     --secret-string '{"url":"https://mehuvnuwnhrvuirpuipr.supabase.co","serviceRoleKey":"…"}'
   ```
5. **Install void-swarm** on the repositories of the projects with PR reviewers. A pull request then gets its project's if its
   author's Void account has their GitHub account on it (linked when they connect GitHub in the app) and is in the
   project's org, and the project's creator and each reviewer's last editor can read the repository on GitHub.

Deploying again (`npx cdk deploy`) updates the functions. A message that fails the worker every time ends in the dead-letter
queue, and the alarm goes off (emailed with `-c alarmEmail=…`): the worker's log says why.

## Checks

```bash
pnpm --filter @void/pr-reviewers test        # node --test, with tsx; no network
pnpm --filter @void/pr-reviewers typecheck
cd apps/pr-reviewers/infra && npx cdk synth      # no AWS credentials needed
```
