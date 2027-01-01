import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { GitHubAccount, PendingComment, PullRequestComment, PullRequestDetails, PullRequestSummary, ReviewComment } from "../shared/types";
import { adopt, exec, release } from "./children";
import { CO_AUTHOR, commitCreditHandlers } from "./commitCredit";
import { dataFile } from "./data";
import { emit, type Handlers } from "./ipc";
import { shellEnv } from "./shellEnv";
import { timeLimited } from "./timeLimit";
import { onPath } from "./which";

const NOT_INSTALLED = "The GitHub CLI (gh) isn’t installed.";

/**
 * The GitHub CLI: the first on the app's PATH, else on the login shell's (an app opened from the Dock doesn't get Homebrew's).
 * Not found ("gh"), it's looked for again next time: installed meanwhile, Try again finds it.
 */
let binary: Promise<string> | null = null;
async function ghBinary(): Promise<string> {
  binary ??= (async () => onPath("gh", process.env.PATH) ?? onPath("gh", (await shellEnv()).PATH) ?? "gh")();
  const found = await binary;
  if (found === "gh") binary = null;
  return found;
}
/** GitHub's answer once the account's requests for the hour are spent, said plainly: its own is an ID for its support and its terms of service. */
const SPENT = /API rate limit (?:already )?exceeded/;
const LIMIT_SPENT = "GitHub’s hourly request limit for your account is used up. Your agents’ commands count toward it. It resets within the hour.";
const missing = (err: unknown) => err instanceof Error && "code" in err && err.code === "ENOENT";
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const quiet = () => ({ ...process.env, GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" });

/** `partly`: what GraphQL could answer is an answer, though part of it failed, which gh calls a failure. */
async function gh(args: string[], { cwd, input, timeout = 30_000, partly = false }: { cwd?: string; input?: string; timeout?: number; partly?: boolean } = {}): Promise<string> {
  const file = await ghBinary();
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { cwd, timeout, env: { ...quiet(), GH_PROMPT_DISABLED: "1" }, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      release(child.pid);
      if (!err || (partly && stdout.startsWith('{"data":{'))) resolve(stdout);
      else if (SPENT.test(stderr)) reject(new Error(LIMIT_SPENT));
      else reject(new Error(missing(err) ? NOT_INSTALLED : stderr.trim() || err.message));
    });
    adopt(child.pid, false);
    child.stdin?.end(input);
  });
}
/** What the GitHub CLI says, read as `schema` has it. */
export const ghJson = async <T>(schema: z.ZodType<T>, args: string[], options?: Parameters<typeof gh>[1]) => schema.parse(JSON.parse(await gh(args, options)));
/**
 * What GitHub answers a GraphQL query, by its fields' names: one that isn't there (a pull request, say) is null, the rest as asked.
 * Given up on past `ms`, however gh hangs.
 */
export async function askGitHub(host: string, query: string, ms: number): Promise<Record<string, unknown>> {
  const ask = () => ghJson(z.object({ data: z.record(z.string(), z.unknown()) }), ["api", "--hostname", host, "graphql", "-f", `query=${query}`], { timeout: ms + 1000, partly: true });
  return (await timeLimited(ms, "GitHub took too long to answer. Try again in a minute.", ask)).data;
}
/** A GitHub login: letters, digits and single hyphens, 39 at most; anything else the CLI says isn't one. */
const loginOf = (said: string) => (/^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/.test(said) ? said : null);
const ghUser = () => gh(["config", "get", "user", "--host", "github.com"]).then((out) => loginOf(out.trim()), () => null);
/** The GitHub CLI's login when Void signed it in: Disconnect signs that one out again, and leaves one signed in before Void alone. */
const ours = dataFile<{ cli?: string }>("github.json", () => ({}));

/** Nothing's asked of GitHub: quick, and right offline. */
async function gitHubAccount(): Promise<GitHubAccount> {
  if ((await ghBinary()) === "gh") return { gh: false, signedIn: false, login: null };
  const signedIn = await gh(["auth", "token", "--hostname", "github.com"]).then(() => true, () => false);
  return { gh: true, signedIn, login: signedIn ? await ghUser() : null };
}

/** GitHub's device sign-in, its code and the page to enter it on sent to the page ("github:code"). Then git signs in with it too (to push new projects). */
async function signIn(signal: AbortSignal): Promise<void> {
  const file = await ghBinary();
  await new Promise<void>((resolve, reject) => {
    // Not run in a terminal, it doesn't ask anything or open the browser itself: it prints the code and the page, and waits.
    const child = spawn(file, ["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web"], { env: quiet(), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    adopt(child.pid, false);
    let said = "";
    let shown = false;
    const read = (chunk: Buffer) => {
      said += chunk.toString();
      const code = /one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(said)?.[1];
      if (!code || shown) return;
      shown = true;
      emit("github:code", code, /https:\/\/\S+/.exec(said.slice(said.indexOf(code)))?.[0] ?? "https://github.com/login/device");
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    const stop = () => child.kill();
    signal.addEventListener("abort", stop, { once: true });
    child.on("error", (err) => reject(missing(err) ? new Error(NOT_INSTALLED) : err));
    child.on("close", (status) => {
      release(child.pid);
      signal.removeEventListener("abort", stop);
      if (signal.aborted) reject(new DOMException("Signing in was stopped.", "AbortError"));
      else if (status === 0) resolve();
      else reject(new Error(said.trim().split("\n").at(-1) || "Signing in to GitHub didn’t work."));
    });
    child.stdin.end();
  });
  await gh(["auth", "setup-git", "--hostname", "github.com"]);
}

let signingIn: AbortController | null = null;

/** The GitHub account new projects' repositories are made with, and pull requests opened as: the GitHub CLI's. */
export const gitHubHandlers = {
  gitHubAccount,
  signInToGitHub: async () => {
    signingIn?.abort();
    const controller = (signingIn = new AbortController());
    try {
      await signIn(controller.signal);
    } finally {
      if (signingIn === controller) signingIn = null;
    }
    const account = await gitHubAccount();
    const { login } = account;
    if (login) await ours.change(() => ({ cli: login }));
    return account;
  },
  cancelGitHubSignIn: () => signingIn?.abort(),
} satisfies Partial<Handlers>;

/** The GitHub CLI signed out if Void signed it in and it's still that account; one signed in before Void is left as it is. */
export async function signOutOurCli(): Promise<void> {
  const { cli } = await ours.read();
  if (!cli) return;
  await ours.change(() => ({}));
  if ((await ghUser())?.toLowerCase() === cli.toLowerCase()) await gh(["auth", "logout", "--hostname", "github.com", "--user", cli]);
}

/** The letters, digits, - _ and . GitHub allows, anything else a hyphen. */
export function repoName(name: string): string {
  const cleaned = name
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 100);
  if (!cleaned) throw new Error("A GitHub repository’s name needs a letter or digit.");
  return cleaned;
}

/**
 * `folder`, its README committed, and unless it's local a private repository of its name on GitHub as its origin, or nothing if
 * that can't be made. Its first push failing leaves it made, to push from later: `pushError` says why.
 */
export async function createProjectRepo(name: string, folder: string, github: boolean): Promise<{ pushError: string | null }> {
  if (existsSync(folder)) throw new Error(`There’s already a folder at ${folder}.`);
  const git = (...args: string[]) =>
    exec("git", args, { cwd: folder }).catch((err: unknown) => {
      throw new Error((err instanceof Error && "stderr" in err && String(err.stderr).trim()) || message(err));
    });
  await mkdir(folder, { recursive: true });
  try {
    await git("init", "--initial-branch", "main");
    await writeFile(path.join(folder, "README.md"), `# ${name}\n`);
    await git("add", "README.md");
    const initial = (await commitCreditHandlers.getCommitCredit()) ? `Initial commit\n\n${CO_AUTHOR}` : "Initial commit";
    await git(...(await identity(folder)), "commit", "--message", initial);
    if (github) await gh(["repo", "create", path.basename(folder), "--private", "--source", ".", "--remote", "origin"], { cwd: folder, timeout: 120_000 });
  } catch (err) {
    await rm(folder, { recursive: true, force: true });
    throw err;
  }
  if (!github) return { pushError: null };
  return git("push", "--set-upstream", "origin", "main").then(
    () => ({ pushError: null }),
    (err: unknown) => ({ pushError: message(err) }),
  );
}

/**
 * A team's project set up here (main/teamProjects.ts): `repo` (github.com/owner/name) cloned into `folder` by the GitHub CLI,
 * so a private one clones as the account signed in to it can; given as long as a big one takes.
 */
export async function cloneRepo(repo: string, folder: string): Promise<void> {
  if (existsSync(folder)) throw new Error(`There’s already a folder at ${folder}.`);
  await gh(["repo", "clone", repo.replace(/^github\.com\//, ""), folder], { timeout: 30 * 60_000 });
}

/** `-c` options giving a commit an author when git has none: the GitHub account, by its no-reply address. */
async function identity(folder: string): Promise<string[]> {
  if (await exec("git", ["var", "GIT_COMMITTER_IDENT"], { cwd: folder }).then(() => true, () => false)) return [];
  const user = await ghJson(z.object({ login: z.string(), id: z.number(), name: z.string().nullish() }), ["api", "user"]);
  return ["-c", `user.name=${user.name || user.login}`, "-c", `user.email=${user.id}+${user.login}@users.noreply.github.com`];
}

const author = z
  .object({ login: z.string() })
  .nullable()
  .transform((a) => a?.login ?? "ghost");
const time = z
  .string()
  .nullable()
  .transform((iso) => (iso ? Date.parse(iso) : 0));
const Summary = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
  author,
  headRefName: z.string(),
  createdAt: time,
  // Not every gh (nor every test's) says these: none, "" or 0.
  baseRefName: z.string().nullish().transform((branch) => branch ?? ""),
  mergedAt: z.string().nullish().transform((iso) => (iso ? Date.parse(iso) : 0)),
  closedAt: z.string().nullish().transform((iso) => (iso ? Date.parse(iso) : 0)),
});
// Its lines added and removed, as its row's history shows them (docs/design.md, Task row); not every gh (nor test) says them.
const Listed = z.array(Summary.extend({ isCrossRepository: z.boolean(), additions: z.number().nullish().transform((n) => n ?? undefined), deletions: z.number().nullish().transform((n) => n ?? undefined) }));
const Note = z.object({ id: z.string(), author, body: z.string() });
const Viewed = Summary.extend({
  body: z.string(),
  baseRefName: z.string(),
  additions: z.number(),
  deletions: z.number(),
  comments: z.array(Note.extend({ createdAt: time, url: z.string().nullish() })),
  reviews: z.array(Note.extend({ state: z.string(), submittedAt: time })),
});
const LineComment = z.object({
  id: z.number(),
  path: z.string(),
  line: z.number().nullable(),
  side: z.string().nullable(),
  body: z.string(),
  created_at: time,
  in_reply_to_id: z.number().nullable(),
  user: z.string().nullable(),
});
/**
 * The comments on its lines, by GraphQL as the rest of its page is, not REST's pulls/N/comments: that counts toward the limit
 * agents spend reading CI, and once they had, no pull request's page would open.
 */
const LINE_COMMENTS = `query($owner: String!, $repo: String!, $number: Int!, $endCursor: String) {
  repository(owner: $owner, name: $repo) { pullRequest(number: $number) { reviewThreads(first: 100, after: $endCursor) {
    pageInfo { hasNextPage endCursor }
    nodes { path line diffSide comments(first: 100) { nodes { fullDatabaseId state body createdAt author { login } replyTo { fullDatabaseId } } } }
  } } }
}`;
// One a line, as LineComment has them; not those of a review the user hasn't submitted yet on GitHub.
const EACH_COMMENT = `.data.repository.pullRequest.reviewThreads.nodes[] | {path, line, side: .diffSide} + (.comments.nodes[] | select(.state != "PENDING")
  | {id: (.fullDatabaseId | tonumber), body, created_at: .createdAt, in_reply_to_id: (.replyTo.fullDatabaseId | if . then tonumber else . end), user: .author.login})`;
const Verdict = z.enum(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED"]) satisfies z.ZodType<PullRequestComment["review"]>;

const listed = new Map<string, { at: number; prs: Promise<PullRequestSummary[]> }>();
/** Each repository's as GitHub last gave them, for when it can't be reached: its rows would lose their pull requests till it was. */
const lastListed = new Map<string, PullRequestSummary[]>();

/** Newest first, not forks' (their branch names aren't this repository's); cached for a minute; [] for none on GitHub, or never signed in. */
export function repoPullRequests(repo: string): Promise<PullRequestSummary[]> {
  const cached = listed.get(repo);
  if (cached && Date.now() - cached.at < 60_000) return cached.prs;
  const fields = "number,title,url,state,isDraft,author,baseRefName,headRefName,createdAt,mergedAt,closedAt,isCrossRepository,additions,deletions";
  const prs = ghJson(Listed, ["pr", "list", "--state", "all", "--limit", "200", "--json", fields], { cwd: repo, timeout: 15_000 }).then(
    (all) => {
      const ours = all.flatMap(({ isCrossRepository, ...pr }) => (isCrossRepository ? [] : [pr])).sort((a, b) => b.createdAt - a.createdAt);
      lastListed.set(repo, ours);
      return ours;
    },
    () => lastListed.get(repo) ?? [],
  );
  listed.set(repo, { at: Date.now(), prs });
  return prs;
}

/**
 * One may have been opened or merged, say by an agent. Whatever may change one calls this, then worktreeChanged (status.ts):
 * the sidebar's rows aren't read again by themselves but in the project shown, so they'd go on saying Pushed. Reading every
 * project's instead costs too much (3 s of git for 94 worktrees).
 */
export function forgetPullRequests(): void {
  listed.clear();
}

/**
 * A command that may open, merge or close one: a push (GitHub merges one whose commits are all pushed to its base), or the
 * GitHub CLI's, not one that only reads (gh pr checks: agents run those most, and each list read counts toward GitHub's limit).
 */
export const changesPullRequests = (command: string): boolean => /\bpush\b|\bgh\b[^]*\b(new|create|merge|close|reopen|ready|edit|mutation|PUT|PATCH|POST)\b/.test(command);

interface PullRequestRef {
  host: string;
  owner: string;
  repo: string;
  number: number;
}

const refOf = (host: string, match: RegExpExecArray | null): PullRequestRef | null => {
  const [, owner, repo, number] = match ?? [];
  return owner && repo && number ? { host, owner, repo, number: Number(number) } : null;
};

export function parsePullRequestUrl(url: string): PullRequestRef | null {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "https:" && parsed?.protocol !== "http:") return null;
  return refOf(parsed.host, /^\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:\/|$)/.exec(parsed.pathname));
}

const repoArg = (ref: PullRequestRef) => `${ref.host}/${ref.owner}/${ref.repo}`;

/** Its URL, "owner/repo#number", or its number in the repository at `cwd`. */
async function resolvePullRequest(input: string, cwd: string | null): Promise<PullRequestRef> {
  const text = input.trim();
  const ref = parsePullRequestUrl(text) ?? refOf("github.com", /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(text));
  if (ref) return ref;
  const number = /^#?(\d+)$/.exec(text)?.[1];
  if (!number) throw new Error("That isn’t a pull request: give its number or its URL.");
  if (!cwd) throw new Error("Give the pull request’s URL: there’s no repository here to find its number in.");
  const found = parsePullRequestUrl((await ghJson(z.object({ url: z.string() }), ["pr", "view", number, "--json", "url"], { cwd })).url);
  if (!found) throw new Error("Couldn’t find that pull request.");
  return found;
}

export async function pullRequest(input: string, cwd: string | null): Promise<PullRequestDetails> {
  const ref = await resolvePullRequest(input, cwd);
  const number = String(ref.number);
  const fields = "number,title,body,url,state,isDraft,author,baseRefName,headRefName,createdAt,mergedAt,closedAt,additions,deletions,comments,reviews";
  const [{ comments, reviews, ...view }, changes, lines] = await Promise.all([
    ghJson(Viewed, ["pr", "view", number, "--repo", repoArg(ref), "--json", fields]),
    // A diff GitHub won't give (too large, say) leaves the rest to see.
    gh(["pr", "diff", number, "--repo", repoArg(ref), "--color", "never"]).then(
      (diff) => ({ diff }),
      (err: unknown) => ({ diff: "", diffError: message(err) }),
    ),
    gh(["api", "--hostname", ref.host, "graphql", "--paginate", "-f", `owner=${ref.owner}`, "-f", `repo=${ref.repo}`, "-F", `number=${number}`, "-f", `query=${LINE_COMMENTS}`, "--jq", EACH_COMMENT]).then(
      (out) => out.split("\n").filter(Boolean).map((line) => LineComment.parse(JSON.parse(line))),
    ),
  ]);
  // A review with nothing to say beyond its line comments shows by those.
  const said = reviews.filter((r) => r.body.trim() || (r.state !== "COMMENTED" && r.state !== "PENDING"));
  const conversation: PullRequestComment[] = [
    ...comments.map(({ url, ...c }) => {
      const anchor = url?.split("#")[1];
      return { ...c, ...(anchor && { anchor }) };
    }),
    ...said.map(({ state, submittedAt, ...r }) => {
      const review = Verdict.safeParse(state).data;
      return { ...r, createdAt: submittedAt, ...(review && { review }) };
    }),
  ].sort((a, b) => a.createdAt - b.createdAt);
  const reviewComments = lines
    .map(({ in_reply_to_id, created_at, user, side, ...c }): ReviewComment => ({
      ...c,
      side: side === "LEFT" ? "LEFT" : "RIGHT",
      author: user ?? "ghost",
      createdAt: created_at,
      ...(in_reply_to_id !== null && { inReplyTo: in_reply_to_id }),
    }))
    .sort((a, b) => a.createdAt - b.createdAt);
  return { ...view, conversation, reviewComments, ...changes };
}

/** One review that comments, neither approving nor asking for changes. */
export async function postReview(url: string, comments: PendingComment[]): Promise<void> {
  const ref = parsePullRequestUrl(url);
  if (!ref) throw new Error("That isn’t a pull request’s URL.");
  const review = { event: "COMMENT", comments: comments.map(({ path, line, side, body }) => ({ path, line, side, body })) };
  await gh(["api", "--hostname", ref.host, "--method", "POST", `repos/${ref.owner}/${ref.repo}/pulls/${ref.number}/reviews`, "--input", "-"], { input: JSON.stringify(review) });
}
