import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "../supabase";
import { reply, uuid } from "./billing-store";

// Comments on a pull request as Void's GitHub App, for a review a PR bot did on someone's Mac, and shows the review as a check on
// its commit (pr-bot-check.ts). The app's key stays here. As
// the app can write to every repository it's installed on, it only does so for someone who could write to that one themselves.
const API = "https://api.github.com";
const REQUEST_MS = 10_000;
// Under the 30 seconds the desktop waits (apps/desktop/src/main/prComment.ts). Past that it asks again, then posts from the
// person's own account, and this would still be adding a comment of its own.
const TOTAL_MS = 25_000;
// GitHub takes 65,536 characters.
const BODY_LIMIT = 65_000;
const COMMENT_PAGES = 10;

type Code = "bad_request" | "signed_out" | "no_access" | "not_found" | "not_installed" | "unavailable";

/** What the caller is told: never a token, nor anything GitHub or the database said. */
export class CommentError extends Error {
  constructor(readonly status: number, readonly code: Code, message: string) { super(message); }
}

const signedOut = () => new CommentError(401, "signed_out", "Sign in again to comment on pull requests.");
const noAccess = (message: string) => new CommentError(403, "no_access", message);
export const notFound = (message: string) => new CommentError(404, "not_found", message);
export const notInstalled = () => new CommentError(409, "not_installed", "Void’s GitHub App can’t comment on this repository.");
export const unavailable = (service = "GitHub") => new CommentError(502, "unavailable", `Couldn’t reach ${service}. Try again in a minute.`);

/** A row of pr_bot_comment_target() (supabase/migrations/20261226120000_local_pr_bots.sql). */
export interface Target {
  allowed: boolean;
  bot_id: string;
  repo: string;
  pr_number: number;
  status: string;
  comment: string | null;
  comment_id: number | null;
  github_login: string | null;
  github_id: number | null;
}

/** A review's row, as its check says it. */
export interface Reviewed {
  head_sha: string;
  status: string;
  /** It passed with a warning (its status then passed: supabase/migrations' pr_bot_warned); none from a database from before warnings. */
  warned?: boolean;
  summary: string | null;
  pr_url: string | null;
  comment_url: string | null;
  bot: { name: string } | null;
}

export function database(signal: AbortSignal) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) throw unavailable("Void");
  const db = createClient(SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]) }) },
  });
  return {
    async authenticate(token: string) {
      const { data, error } = await db.auth.getUser(token);
      // Only a refused session is a reason to sign in again.
      if (error && !(error.status && error.status >= 400 && error.status < 500 && error.status !== 429)) throw unavailable("Void");
      if (error || !data.user) throw signedOut();
      return data.user.id;
    },
    async target(review: string, user: string) {
      const { data, error } = await db.rpc("pr_bot_comment_target", { p_review: review, p_user: user });
      if (error) throw unavailable("Void");
      return (data as Target[])[0];
    },
    async review(id: string) {
      const ask = (columns: string) => db.from("pr_bot_reviews").select(`${columns}, bot:pr_bots(name)`).eq("id", id).maybeSingle();
      let { data, error } = await ask("head_sha, status, warned, summary, pr_url, comment_url");
      // A database from before warnings has no warned: each review as it was kept, a warning's a pass.
      if (error?.code === "42703" && /warned/.test(error.message)) ({ data, error } = await ask("head_sha, status, summary, pr_url, comment_url"));
      if (error) throw unavailable("Void");
      return data as unknown as Reviewed | null;
    },
    async save(review: string, comment: Posted) {
      const { error } = await db.from("pr_bot_reviews").update({ comment_id: comment.id, comment_url: comment.url }).eq("id", review);
      // It's on GitHub by now, and found there again by its marker. Failing here would have the desktop post it twice.
      if (error) console.error("PR bot comment not saved", error.code);
    },
  };
}

/** The repository's path in GitHub's API, from a project's "github.com/owner/name". Null for one that isn't on GitHub. */
export function repository(repo: string) {
  const [, owner, name] = repo.match(/^github\.com\/([a-z0-9][a-z0-9_-]{0,99})\/([a-z0-9_.-]{1,100})$/i) ?? [];
  if (!owner || name === "." || name === "..") return null;
  return { name, path: `/repos/${owner}/${name}` };
}

const mark = (bot: string) => `<!-- void-pr-bot:${bot} -->`;

/** What a review says, mentioning no one and commanding no other bot. */
export const quietly = (text: string) => text
  .replace(/&(?:#0*64(?!\d)|#x0*40(?![\da-f])|commat);?/gi, "@")
  .replace(/@(?!\u{200B})/gu, "@\u{200B}")
  .replace(/^([^\S\r\n]*)\//gm, "$1\u{200B}/");

/**
 * The comment as posted: under a marker the page doesn't show, which says whose it is. A pull request can steer what a review
 * says, so a zero width space after each @ keeps it from mentioning anyone, and one before a / that starts a line keeps the
 * line from being a command to another bot, as apps/bots does.
 */
export function commentBody(bot: string, text: string) {
  // Cut after that, which makes it longer. Never through the middle of a character.
  return `${mark(bot)}\n${quietly(text)}`.slice(0, BODY_LIMIT).replace(/\p{Surrogate}$/u, "");
}

/** The app's ID and key. Null when this server doesn't have them. */
export function appKey(): { id: string; key: KeyObject } | null {
  const id = process.env.VOID_GITHUB_APP_ID?.trim();
  const pem = process.env.VOID_GITHUB_APP_PRIVATE_KEY?.trim().replace(/\\n/g, "\n");
  if (!id || !pem) return null;
  try {
    return { id, key: createPrivateKey(pem) };
  } catch {
    console.error("VOID_GITHUB_APP_PRIVATE_KEY isn’t a private key");
    return null;
  }
}

/** What the app signs in to GitHub with, for nine minutes (ten is the most). Dated back a minute, in case the clocks differ. */
export function appToken({ id, key }: { id: string; key: KeyObject }, now = Math.floor(Date.now() / 1000)) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: id })}`;
  return `${claims}.${sign("RSA-SHA256", Buffer.from(claims), key).toString("base64url")}`;
}

/**
 * GitHub's API with a token. Gives a 2xx's JSON, and just the status for a refusal the caller has a meaning for. Anything else
 * is GitHub's trouble. No redirects: a moved repository answers with one, and may not be the one that was checked.
 */
function gitHub(token: string, signal: AbortSignal) {
  return async function call<T>(method: string, path: string, body?: object): Promise<{ status: number; data?: T }> {
    let response: Response;
    let data: T | undefined;
    try {
      response = await fetch(API + path, {
        method,
        headers: {
          Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "User-Agent": "Void",
          "X-GitHub-Api-Version": "2022-11-28", ...(body && { "Content-Type": "application/json" }),
        },
        body: body && JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]),
      });
      if (response.ok) data = await response.json() as T;
    } catch {
      throw unavailable();
    }
    // GitHub's rate limits answer 403 as well as 429.
    const limited = response.status === 429 || (response.status === 403
      && (response.headers.has("retry-after") || response.headers.get("x-ratelimit-remaining") === "0"));
    if (limited || response.status >= 500) throw unavailable();
    return { status: response.status, data };
  };
}
export type GitHub = ReturnType<typeof gitHub>;

interface Comment {
  id: number;
  html_url: string;
  body?: string;
  issue_url?: string;
  performed_via_github_app?: { id: number } | null;
}
interface Posted { id: number; url: string }

/** What the app is on a repository for: to comment on its pull requests, or to put checks on their commits. */
type Permission = "pull_requests" | "checks";

/** GitHub as the app on this one repository, able to do nothing there but what it's asked for. */
export async function installed(app: { id: string; key: KeyObject }, repo: { name: string; path: string }, signal: AbortSignal, to: Permission = "pull_requests") {
  const asApp = gitHub(appToken(app), signal);
  const { status, data: installation } = await asApp<{ id: number; permissions?: Partial<Record<Permission, string>>; suspended_at?: string | null }>(
    "GET", `${repo.path}/installation`);
  if (status === 401) console.error("GitHub refused Void’s GitHub App key");
  if (!Number.isSafeInteger(installation?.id) || installation!.suspended_at || installation!.permissions?.[to] !== "write") throw notInstalled();
  const { data: access } = await asApp<{ token: string }>("POST", `/app/installations/${installation!.id}/access_tokens`, {
    repositories: [repo.name], permissions: { [to]: "write", metadata: "read" },
  });
  if (!access?.token) throw notInstalled();
  return gitHub(access.token, signal);
}

/** Whether the person can write to the repository themselves. A login can change hands, so the account's ID has to match too. */
export async function canWrite(github: GitHub, path: string, login: string, id: number) {
  const { data } = await github<{ permission?: string; user?: { id: number } | null }>(
    "GET", `${path}/collaborators/${encodeURIComponent(login)}/permission`);
  return data?.user?.id === id && ["write", "maintain", "admin"].includes(data.permission ?? "");
}

/**
 * The comment the bot already has on the pull request. The one its rows name is only where to look first: teammates write those,
 * and running a review again deletes them. So a comment counts only if this app made it, on this pull request, for this bot.
 */
async function existing(github: GitHub, path: string, appId: string, target: Target) {
  const ours = (comment?: Comment) => String(comment?.performed_via_github_app?.id) === appId
    && !!comment!.body?.startsWith(mark(target.bot_id)) && !!comment!.issue_url?.endsWith(`/issues/${target.pr_number}`);
  if (Number.isSafeInteger(target.comment_id)) {
    const { data } = await github<Comment>("GET", `${path}/issues/comments/${target.comment_id}`);
    if (ours(data)) return data;
  }
  for (let page = 1; page <= COMMENT_PAGES; page++) {
    const { status, data } = await github<Comment[]>("GET", `${path}/issues/${target.pr_number}/comments?per_page=100&page=${page}`);
    // Not knowing isn't the same as none: it could comment twice.
    if (!data) throw status === 403 ? notInstalled() : unavailable();
    const found = data.find(ours);
    if (found || data.length < 100) return found;
  }
}

/** Edits the bot's comment on the pull request, or adds it. */
async function post(github: GitHub, path: string, appId: string, target: Target): Promise<Posted> {
  const body = commentBody(target.bot_id, target.comment!);
  const before = await existing(github, path, appId, target);
  let answer = before && await github<Comment>("PATCH", `${path}/issues/comments/${before.id}`, { body });
  // Deleted since.
  if (!answer || answer.status === 404) answer = await github<Comment>("POST", `${path}/issues/${target.pr_number}/comments`, { body });
  if (answer.status === 403) throw notInstalled();
  if (!answer.data) throw unavailable();
  return { id: answer.data.id, url: answer.data.html_url };
}

/** Whose review it is, asked by them. */
export async function asked(request: Request, signal: AbortSignal) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw signedOut();
  const review = (await request.json().catch(() => null))?.review;
  if (!uuid(review)) throw new CommentError(400, "bad_request", "Choose a review.");
  const db = database(signal);
  const user = await db.authenticate(token);
  const target = await db.target(review, user);
  if (!target) throw notFound("This review is gone.");
  if (!target.allowed) throw noAccess("Only whoever ran a review can post it.");
  return { db, review: review as string, target };
}

/** Its repository on GitHub, as the app, once it's sure the person could write there themselves. */
export async function onGitHub(target: Target, signal: AbortSignal, to: Permission) {
  const app = appKey();
  const repo = repository(target.repo);
  if (!app || !repo) throw notInstalled();
  if (!target.github_login || !target.github_id) throw noAccess("Connect your GitHub account to comment on pull requests.");
  const github = await installed(app, repo, signal, to);
  if (!await canWrite(github, repo.path, target.github_login, target.github_id)) {
    throw noAccess("Your GitHub account can’t write to this repository.");
  }
  return { app, repo, github };
}

/** What went wrong, answered. */
export function failed(error: unknown, what: "comment" | "check") {
  if (error instanceof CommentError) return reply({ error: error.message, code: error.code }, error.status);
  // The error itself may hold a token, or a private repository's name.
  console.error(`PR bot ${what} failed`, error instanceof Error ? error.name : "unknown");
  return reply({ error: `Couldn’t post the ${what}.`, code: "unavailable" }, 502);
}

export const timeLimit = () => AbortSignal.timeout(TOTAL_MS);

export async function postPrBotComment(request: Request) {
  try {
    const signal = timeLimit();
    const { db, review, target } = await asked(request, signal);
    if (!["passed", "failed"].includes(target.status) || !target.comment?.trim()) throw notFound("This review has nothing to post.");
    const { app, repo, github } = await onGitHub(target, signal, "pull_requests");
    const { status, data: pull } = await github<{ number: number }>("GET", `${repo.path}/pulls/${target.pr_number}`);
    if (status === 403) throw notInstalled();
    if (pull?.number !== target.pr_number) throw notFound("This pull request isn’t in the project’s repository.");

    const posted = await post(github, repo.path, app.id, target);
    await db.save(review, posted);
    return reply(posted);
  } catch (error) {
    return failed(error, "comment");
  }
}
