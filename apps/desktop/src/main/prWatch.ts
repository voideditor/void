import { asksFiles, takesFiles, takesPr, type PrEvent, type PrRule } from "../shared/triggers";
import { sessionAt } from "../shared/sessions";
import { repoDefaultBranch } from "./branches";
import { dataFile, store } from "./data";
import { repoOf } from "./gitHubRepos";
import { filesIn, openPullRequests, rangeOf, type OpenPr } from "./openPullRequests";
import * as repoReviewers from "./repoReviewers";
import { repliesHeld } from "./replies";
import { shownWorktrees } from "./state";
import type { StoredProject } from "./store";
import { firePr, triggered } from "./triggers";

/**
 * The pull requests opened from your sessions on this computer, watched for what triggers go by (docs/design.md, Triggers; the user's
 * call, Dec 26: "for now pr bots should be run on whoever's computer did the pr in void"): once a minute, and as a session's turn
 * ends, one request of GitHub's for each repository with a PR bot or a pull request trigger, none for the rest. A pull request is a session's as its
 * branch is one a session here works on, never a fork's: a stranger's is nobody's here, so nothing's ever triggered by one.
 *
 * What happened since the last look is worked out from where each was then, kept here, so what happens while the app's closed is seen as it
 * next opens: as GitHub Actions has it, but for several pushes between looks, which are one.
 */
interface Seen { sha: string; draft: boolean; open: boolean }
interface Watched {
  /** When this computer first looked: nothing opened before is new. */
  since: number;
  /** By their URLs. */
  prs: Record<string, Seen>;
}
const file = dataFile<Watched>("pull-requests.json", () => ({ since: Date.now(), prs: {} }));

const checks = process.argv.includes("--mock-ai");
const EVERY = (checks && Number(process.env.VOID_PRS_EVERY_MS)) || 60_000;

/** A pull request one of your sessions opened: where that session's own chat works, and the chats that work on its branch. */
export interface SessionPr { pr: OpenPr; task: string; chats: string[] }

/** What's happened to one since it was last looked at. */
export function eventsOf(was: Seen | undefined, now: Pick<OpenPr, "headRefOid" | "isDraft">): PrEvent[] {
  if (!was) return ["opened"];
  if (!was.open) return ["reopened"];
  return [...(was.sha !== now.headRefOid ? ["synchronize" as const] : []), ...(was.draft && !now.isDraft ? ["ready_for_review" as const] : [])];
}

/** Those of `prs` a project's sessions here opened: each of a branch one works on. */
async function sessionPrs(project: StoredProject & { path: string }, prs: readonly OpenPr[]): Promise<SessionPr[]> {
  const [worktrees, threads, main] = await Promise.all([shownWorktrees(project), store.threads(), repoDefaultBranch(project.path)]);
  return prs.flatMap((pr) => {
    if (pr.isCrossRepository || pr.headRefName === main) return [];
    const at = worktrees.find((w) => w.branch === pr.headRefName);
    const session = at && sessionAt(threads, at.path);
    if (!at || !session) return [];
    const task = threads.find((t) => t.id === session)?.worktreePath ?? at.path;
    return [{ pr, task, chats: threads.filter((t) => t.worktreePath === at.path).map((t) => t.id) }];
  });
}

/** Whether a rule takes what happened to a pull request, its files read only if it asks. */
async function takes(rule: PrRule, events: PrEvent[], pr: OpenPr, repo: string): Promise<boolean> {
  if (!takesPr(rule, events, { base: pr.baseRefName, draft: pr.isDraft })) return false;
  return !asksFiles(rule) || takesFiles(rule, await filesIn(repo, await rangeOf(repo, pr)));
}

/** A bot's to review now (prBotRuns.ts, which this knows nothing else of). */
export type Review = (botId: string, project: StoredProject & { path: string }, at: Pick<SessionPr, "pr" | "task">) => Promise<void>;
let review: Review = async () => {};

/** What happened to one pull request, told to each bot and chat it triggers: opened, to those there by then. */
async function tell(project: StoredProject & { path: string }, { pr, task, chats }: SessionPr, events: PrEvent[], since: number): Promise<void> {
  const isNew = (from: number) => !events.includes("opened") || pr.createdAt >= Math.max(from, since);
  const failed = (err: unknown) => console.error(`Couldn't tell of pull request #${pr.number}:`, err);
  for (const bot of await repoReviewers.ofProject(project.id)) {
    if (bot.instructions.trim() && isNew(bot.since ?? 0) && (await takes(bot.rule, events, pr, project.path).catch(() => false))) await review(bot.id, project, { pr, task }).catch(failed);
  }
  for (const chat of await triggered()) {
    // Never told of its own pushes: it'd answer each with another.
    if (chat.projectId !== project.id || chats.includes(chat.id)) continue;
    for (const trigger of chat.triggers ?? []) {
      if (trigger.kind !== "pull_request" || !isNew(trigger.since) || !(await takes(trigger.rule, events, pr, project.path).catch(() => false))) continue;
      await firePr(chat.id, trigger, events, { number: pr.number, title: pr.title, url: pr.url, sha: pr.headRefOid }).catch(failed);
    }
  }
}

async function lookAt(project: StoredProject & { path: string }): Promise<void> {
  const open = await openPullRequests(project.path);
  const found = await sessionPrs(project, open);
  const { since, prs } = await file.read();
  const happened = found.map((at) => ({ at, events: eventsOf(prs[at.pr.url], at.pr) })).filter(({ events }) => events.length > 0);
  // Kept before anyone's told, so a look that fails partway doesn't tell the rest twice.
  const now = Object.fromEntries(found.map(({ pr }): [string, Seen] => [pr.url, { sha: pr.headRefOid, draft: pr.isDraft, open: true }]));
  const repo = await repoOf(project.path);
  const listed = new Set(open.map((pr) => pr.url));
  const shut = Object.entries(prs).filter(([url, was]) => was.open && !!repo && url.toLowerCase().startsWith(`https://${repo}/pull/`) && !listed.has(url)).map(([url, was]): [string, Seen] => [url, { ...was, open: false }]);
  if (happened.length > 0 || shut.length > 0) await file.change((all) => ({ since, prs: { ...all.prs, ...Object.fromEntries(shut), ...now } }));
  for (const { at, events } of happened) await tell(project, at, events, since);
}

/** The projects with a PR bot that says what to check, or an open session with a pull request trigger. */
async function watching(): Promise<(StoredProject & { path: string })[]> {
  const [bots, chats, projects] = await Promise.all([repoReviewers.list(), triggered(), store.projects()]);
  const wanted = new Set<string | null>([...bots.filter((b) => b.instructions.trim()).map((b) => b.projectId), ...chats.filter((t) => t.triggers?.some((one) => one.kind === "pull_request")).map((t) => t.projectId)]);
  return projects.flatMap(({ path, ...p }) => (path && !p.removedAt && wanted.has(p.id) ? [{ ...p, path }] : []));
}

// For the checks (--mock-ai): the looks done so far, so one can wait for a whole look after what it changed.
declare global {
  var prLooks: number | undefined;
}
/** Each project's last look: never two at once, which would both tell what happened. */
const turns = new Map<string, Promise<void>>();
function inTurn(project: StoredProject & { path: string }): Promise<void> {
  const next = (turns.get(project.id) ?? Promise.resolve())
    .then(() => lookAt(project))
    .catch((err: unknown) => console.error(`Couldn't look at ${project.name}'s pull requests:`, err));
  turns.set(project.id, next);
  return next;
}
/** One project's looked at now, as an agent there asks how its checks stand: however many others there are. */
export async function lookAtProject(id: string): Promise<void> {
  if (repliesHeld()) return;
  const project = (await watching()).find((p) => p.id === id);
  if (project) await inTurn(project);
}

let asked = 0;
let looking: Promise<void> | null = null;
/** Every project's looked at now, one after another; asked for again meanwhile, once more after. GitHub not reached: at the next look. */
export function lookAtPrs(): Promise<void> {
  asked++;
  if (repliesHeld()) return looking ?? Promise.resolve();
  looking ??= lookTillDone().finally(() => (looking = null));
  return looking;
}
async function lookTillDone(): Promise<void> {
  for (let done = 0; done < asked; ) {
    done = asked;
    for (const project of await watching()) await inTurn(project);
    if (checks) globalThis.prLooks = (globalThis.prLooks ?? 0) + 1;
  }
}

/** A turn ended: a pull request may have been opened, or pushed to. Looked at soon, but not for each of several ending at once. */
const SOON = Math.min(EVERY, 5000);
let soon: NodeJS.Timeout | null = null;
export function lookSoon(): void {
  soon ??= setTimeout(() => {
    soon = null;
    void lookAtPrs().catch((err: unknown) => console.error("Couldn't look at pull requests:", err));
  }, SOON);
}

/** From now on, each bot a pull request triggers is had review it by `with`. */
export function startPrWatch(reviewing: Review): void {
  review = reviewing;
  // When this computer first looked, kept: what's opened from now on is new.
  void file.change((all) => all).then(() => lookAtPrs()).catch((err: unknown) => console.error("Couldn't start watching pull requests:", err));
  setInterval(() => void lookAtPrs().catch((err: unknown) => console.error("Couldn't look at pull requests:", err)), EVERY);
}
