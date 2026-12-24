import { createPrivateKey } from "node:crypto";
import { createAppAuth } from "@octokit/auth-app";
import { diffFromFiles, type ChangedFile } from "./diff";
import { clip } from "./log";
import type { PullRequestShown } from "./prompt";
import { repoPath } from "./repo";
import type { GitHubAppSecret } from "./secrets";

const API = "https://api.github.com";

/** A pull request, as GitHub gives it. */
export interface PullRequest extends PullRequestShown {
  state: "open" | "closed";
  draft?: boolean;
  user: { login: string; id: number };
  html_url: string;
  head: { ref: string; sha: string };
}

/** How a PR reviewer's check ends: its verdict (success, failure), skipped, or neutral when it couldn't review. */
export type Conclusion = "success" | "failure" | "neutral" | "skipped";

/**
 * What the runner does on GitHub, as the void-swarm app installed on the repository. Repositories are as projects.repo has
 * them. What it writes there (a check's title and summary, a comment) is posted neutralized.
 */
export interface GitHub {
  pull(repo: string, number: number): Promise<PullRequest>;
  /** The pull request's diff; for one too big for GitHub to give whole, one made from its files' patches, to about `budget` characters. */
  diff(repo: string, number: number, budget: number): Promise<string>;
  /**
   * A GitHub account's permission on the repository, as GitHub gives it: admin, write, read or none (none for one with no access
   * to a private repository). An account GitHub doesn't know is an error (404).
   */
  permission(repo: string, login: string, githubId: number): Promise<string>;
  /** Starts a PR reviewer's check on the commit, by its name, in progress till its run's done; its id. */
  startCheck(repo: string, name: string, headSha: string, runId: string): Promise<number>;
  finishCheck(repo: string, checkId: number, conclusion: Conclusion, title: string, summary: string): Promise<void>;
  /** Comments on the pull request; the comment's link. */
  comment(repo: string, number: number, body: string): Promise<string>;
}

/** Zero width space: invisible as GitHub shows text, it keeps an @ from mentioning anyone, and a line from being a command. */
const ZWSP = "\u200B";

/**
 * Text as the app posts it (Claude's review, mostly, which a pull request can steer): with a zero width space after each @, it
 * mentions no one (no person or team is notified, and no bot called on); and with one before a / that starts a line (after any
 * spaces), no line of it is a command to a bot on the repository.
 */
export function neutralize(text: string): string {
  return text.replaceAll("@", `@${ZWSP}`).replace(/^([^\S\r\n]*)\//gm, `$1${ZWSP}/`);
}

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** GitHub's REST API with an installation's token. */
export function gitHub(token: string, request: typeof fetch = fetch): GitHub {
  async function call(method: string, path: string, body?: unknown, accept = "application/vnd.github+json"): Promise<Response> {
    const response = await request(`${API}${path}`, {
      method,
      headers: {
        accept,
        authorization: `Bearer ${token}`,
        "user-agent": "void-swarm",
        "x-github-api-version": "2022-11-28",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new GitHubError(response.status, `GitHub: ${method} ${path} answered ${response.status}: ${clip(await response.text(), 300)}`);
    return response;
  }
  const json = async <T>(method: string, path: string, body?: unknown): Promise<T> => (await call(method, path, body)).json() as Promise<T>;
  return {
    pull: (repo, number) => json("GET", `${repoPath(repo)}/pulls/${number}`),
    async diff(repo, number, budget) {
      try {
        return await (await call("GET", `${repoPath(repo)}/pulls/${number}`, undefined, "application/vnd.github.diff")).text();
      } catch (error) {
        // GitHub doesn't diff a pull request with too many files or lines (406): its files' patches, a page at a time, instead.
        if (!(error instanceof GitHubError) || error.status !== 406) throw error;
        const files: ChangedFile[] = [];
        let size = 0;
        for (let page = 1; page <= 30 && size <= budget; page++) {
          const batch = await json<ChangedFile[]>("GET", `${repoPath(repo)}/pulls/${number}/files?per_page=100&page=${page}`);
          files.push(...batch);
          size += batch.reduce((sum, file) => sum + file.filename.length + (file.patch?.length ?? 0), 0);
          if (batch.length < 100) break;
        }
        return diffFromFiles(files);
      }
    },
    async permission(repo, login, githubId) {
      const access = await json<{ permission: string; user?: { id: number } }>("GET", `${repoPath(repo)}/collaborators/${encodeURIComponent(login)}/permission`);
      // A GitHub login can change hands. Match its permanent ID as well.
      return access.user?.id === githubId ? access.permission : "none";
    },
    async startCheck(repo, name, headSha, runId) {
      const check = await json<{ id: number }>("POST", `${repoPath(repo)}/check-runs`, { name, head_sha: headSha, status: "in_progress", started_at: new Date().toISOString(), external_id: runId });
      return check.id;
    },
    async finishCheck(repo, checkId, conclusion, title, summary) {
      await call("PATCH", `${repoPath(repo)}/check-runs/${checkId}`, {
        status: "completed",
        conclusion,
        completed_at: new Date().toISOString(),
        output: { title: clip(neutralize(title), 200), summary: clip(neutralize(summary.trim() || title), 65_000) },
      });
    },
    async comment(repo, number, body) {
      // Cut once neutralized, which makes it longer, so it's still within GitHub's 65,536 characters.
      return (await json<{ html_url: string }>("POST", `${repoPath(repo)}/issues/${number}/comments`, { body: clip(neutralize(body), 65_000) })).html_url;
    },
  };
}

/**
 * An app's private key as its token library signs with it, PKCS#8: GitHub gives it as PKCS#1 ("BEGIN RSA PRIVATE KEY"). One
 * pasted with its line breaks written as \n works too.
 */
export function pkcs8(privateKey: string): string {
  const pem = privateKey.includes("\\n") ? privateKey.replace(/\\n/g, "\n") : privateKey;
  return createPrivateKey(pem).export({ type: "pkcs8", format: "pem" }).toString();
}

const apps = new Map<string, ReturnType<typeof createAppAuth>>();

/** The app's authentication, made once for its key (it keeps installations' tokens till they're about to expire). */
export function appAuth(secret: Pick<GitHubAppSecret, "appId" | "privateKey">): ReturnType<typeof createAppAuth> {
  const key = `${secret.appId}\n${secret.privateKey}`;
  let auth = apps.get(key);
  if (!auth) {
    auth = createAppAuth({ appId: secret.appId, privateKey: pkcs8(secret.privateKey) });
    apps.set(key, auth);
  }
  return auth;
}

/**
 * GitHub as the app's installation on the repository (the one the webhook named, else the one GitHub finds for the repository),
 * with a token for that repository only, not every one the installation has.
 */
export async function installationGitHub(secret: GitHubAppSecret, installationId: number | null, repo: string): Promise<GitHub> {
  const auth = appAuth(secret);
  const id = installationId || (await installationOf((await auth({ type: "app" })).token, repo));
  const { token } = await auth({ type: "installation", installationId: id, repositoryNames: [repo.split("/")[2]] });
  return gitHub(token);
}

/** The app's installation on a repository, by the app's own token (a JWT). */
async function installationOf(appToken: string, repo: string): Promise<number> {
  const response = await fetch(`${API}${repoPath(repo)}/installation`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${appToken}`, "user-agent": "void-swarm", "x-github-api-version": "2022-11-28" },
  });
  if (!response.ok) throw new GitHubError(response.status, `GitHub: void-swarm isn’t installed on ${repo} (${response.status}).`);
  return ((await response.json()) as { id: number }).id;
}
