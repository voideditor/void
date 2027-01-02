import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { newSettings } from "../shared/chatSettings";
import { COULD_NOT_RUN, gaveVerdict, isError, reviewSaid } from "../shared/reviewRuns";
import type { RepoReviewer, Review, ReviewRun, Thread, Worktree } from "../shared/types";
import { aiSettings, interrupt, reply } from "./ai";
import { learningHandlers } from "./botLearnings";
import { countReviews, type Reviewed } from "./checks";
import { messageOf } from "./cli-agents/types";
import { store, dataFile } from "./data";
import { createWorktree, deleteWorktree } from "./git";
import { stillOpen, thisApp, type AppProcess } from "./instances";
import { emit, type Handlers } from "./ipc";
import { appMessage, branchName } from "./messages";
import { openPullRequests, rangeOf, statOf, subjectOf, type OpenPr } from "./openPullRequests";
import { commenting, showBegun, showEnds } from "./prCheck";
import { comment } from "./prComment";
import { lookAtProject } from "./prWatch";
import { repliesHeld } from "./replies";
import * as repoReviewers from "./repoReviewers";
import * as reviewRuns from "./reviewRuns";
import type { StoredProject } from "./store";
import * as team from "./teamPrBots";

/**
 * PR bots' reviews here (docs/design.md, PR bots): of a pull request a session on this computer opened, as its bot's trigger takes
 * it (prWatch.ts), or that someone ran it on by hand. Each a fresh chat of its own, which reads the pull request in a worktree at
 * its newest commit and only reads (agent/review.ts: it runs nothing, so nothing a pull request says or holds is run), then its comment
 * there. Two at a time across the app, a commit once to a bot; a newer commit stops the review of the one before, and takes its place.
 */
const checks = process.argv.includes("--mock-ai");
const EVERY = (checks && Number(process.env.VOID_REVIEW_EVERY_MS)) || 5000;
const AT_ONCE = 2;
/** How long a bot's deletion waits for its checks to be ended. */
const GONE_MS = 5000;

type Project = StoredProject & { path: string };
/** A review asked for: `task`, where the session that opened the pull request works; none, run by hand on one no session here did. */
interface Asked { botId: string; projectId: string; pr: OpenPr; task: string | null; at: number }

/** Those waiting their turn, kept (pr-review-queue.json): a commit's told of once, so one waiting as the app quits goes on after. */
const queueFile = dataFile<Asked[]>("pr-review-queue.json", () => []);
/** One to a bot and pull request: a newer commit's takes an older one's place. */
const wanted = new Map<string, Asked>();
const placeOf = (botId: string, url: string) => `${botId} ${url}`;
const keepQueue = () => queueFile.change(() => [...wanted.values()]);
/** Reviews being begun: one's stopped once it's begun (its worktree made, its reply going), not before. */
const beginning = new Map<string, Promise<void>>();
/** One being taken for this computer (start): no longer waiting, and with no run of its own yet. */
let starting: Asked | null = null;
/** The reviews ended, or ending, since the app opened: each is ended once, by whatever takes it first. */
const ended = new Set<string>();

function take(run: ReviewRun): boolean {
  if (ended.has(run.id)) return false;
  ended.add(run.id);
  return true;
}

/** Settings › Toggles' Interrupt PR bots (pr-reviews.json): a review of a commit no longer the newest is stopped, unless it's off. */
const settings = dataFile<{ cancelStale?: boolean }>("pr-reviews.json", () => ({}));
const cancelsStale = async (): Promise<boolean> => (await settings.read()).cancelStale !== false;

/** A commit's bots here, by name: those with a review of it asked for or going, on GitHub or not yet, and how those done came out. What an agent's wait on its checks goes by (checks.ts). */
async function reviewsOf(sha: string): Promise<Reviewed> {
  const asked = [...wanted.values(), ...(starting ? [starting] : [])].filter((one) => one.pr.headRefOid === sha);
  const names = await Promise.all(asked.map(async (one) => (await repoReviewers.find(one.botId))?.name));
  const runs = (await reviewRuns.list()).filter((r) => r.commit.sha === sha && r.pr);
  return {
    going: [...names.flatMap((name) => name ?? []), ...runs.flatMap((r) => (r.review.state === "running" ? [r.reviewer] : []))],
    done: runs.flatMap(({ review, reviewer, comment: said }) =>
      review.state === "running" ? [] : [{ name: reviewer, state: isError(review) ? "error" : review.state, said: reviewSaid(review), url: said && "url" in said ? said.url : null }]),
  };
}

const going = async () => (await reviewRuns.list()).filter((r) => r.review.state === "running");

/** One asked for (prWatch.ts): in turn, the commit before it on the same pull request passed over. */
export async function askReview(botId: string, project: Pick<Project, "id">, { pr, task }: { pr: OpenPr; task: string | null }): Promise<void> {
  wanted.set(placeOf(botId, pr.url), { botId, projectId: project.id, pr, task, at: Date.now() });
  await keepQueue();
  if (await cancelsStale()) {
    for (const run of await going()) if (run.reviewerId === botId && run.pr?.url === pr.url && run.commit.sha !== pr.headRefOid) await stop(run, { state: "canceled" });
  }
  void look();
}

/** Run on a pull request by hand (its page's Run), any that's open, one reviewed already too. */
async function runBot(botId: string, number: number): Promise<void> {
  const bot = await repoReviewers.find(botId);
  if (!bot) throw new Error("That PR bot was deleted.");
  if (!bot.instructions.trim()) throw new Error("Write what it should check first.");
  const project = await projectOf(bot.projectId);
  const pr = (await openPullRequests(project.path)).find((p) => p.number === number);
  if (!pr) throw new Error(`Pull request #${number} isn’t open any more.`);
  const now = (await going()).find((r) => r.reviewerId === botId && r.commit.sha === pr.headRefOid);
  // One just stopped is over as it's shown: once it's ended, it runs again.
  if (now && !reviewRuns.stopOf(now.id)) return;
  if (now) await reviewRuns.stopOf(now.id);
  await team.unclaim(botId, pr.headRefOid);
  await reviewRuns.again(botId, pr.headRefOid);
  const task = (await reviewRuns.list()).find((r) => r.pr?.url === pr.url && r.task !== null)?.task ?? null;
  await askReview(botId, project, { pr, task });
}

/** Its row's Stop: canceled by the user, shown so at once however long it takes to end, and the next one's turn. One another copy of the app runs (settleLeft) is that one's to stop. */
async function stopByHand(runId: string): Promise<void> {
  const run = (await going()).find((r) => r.id === runId);
  if (!run) return;
  if (run.app && run.app.pid !== thisApp.pid) throw new Error("Another copy of Void on this computer is running it. Stop it there.");
  // Done already, its verdict on its way: that's how it ends.
  if (ended.has(run.id) && !reviewRuns.stopOf(run.id)) return;
  const stopped = reviewRuns.stopping(run.id, (verdict) => stop(run, verdict));
  emit("state:changed");
  await stopped.finally(() => emit("state:changed"));
  void look();
}

async function projectOf(id: string): Promise<Project> {
  const project = (await store.projects()).find((p) => p.id === id && !p.removedAt);
  if (!project?.path) throw new Error("This project has no folder on this computer.");
  return { ...project, path: project.path };
}

export const prBotHandlers = {
  ...reviewRuns.reviewRunHandlers,
  ...learningHandlers,
  getCancelStaleReviews: cancelsStale,
  setCancelStaleReviews: async (on) => (await settings.change((saved) => ({ ...saved, cancelStale: on }))).cancelStale !== false,
  openPullRequests: async (projectId) => (await openPullRequests((await projectOf(projectId)).path)).map(({ number, title, url }) => ({ number, title, url })),
  runPrBot: runBot,
  stopReview: stopByHand,
} satisfies Partial<Handlers>;

/** Signed out (stopSessions.ts): the reviews waiting stop as those going do, so none starts by itself once someone's signed in. */
export function dropQueuedReviews(): void {
  wanted.clear();
  void keepQueue().catch((err: unknown) => console.error("couldn't clear the reviews waiting:", err));
}

/** From now on; what was being reviewed as an app last quit, settled first. */
export function startPrBots(): void {
  countReviews({ of: reviewsOf, look: lookAtProject });
  void queueFile
    .read()
    .then((left) => {
      // Asked for again since, that's the one.
      for (const one of left) if (!wanted.has(placeOf(one.botId, one.pr.url))) wanted.set(placeOf(one.botId, one.pr.url), one);
      return settleLeft(true);
    })
    .catch((err: unknown) => console.error("couldn't settle the reviews left going:", err))
    .finally(() => setInterval(() => void look(), EVERY));
}

/** What's asked started, as there's room; asked for again while it looks, it looks again once it's done. */
let asked = 0;
let looking = false;
async function look(): Promise<void> {
  asked++;
  if (looking) return;
  looking = true;
  for (let done = 0; done < asked; ) {
    done = asked;
    await lookOnce().catch((err: unknown) => console.error("couldn't start the reviews asked for:", err));
    starting = null;
  }
  looking = false;
}

async function lookOnce(): Promise<void> {
  void showEnds().catch((err: unknown) => console.error("Couldn't end the reviews' checks:", err));
  await settleLeft(false);
  if (wanted.size === 0 || repliesHeld()) return;
  let room = AT_ONCE - (await going()).length;
  const taken = await reviewRuns.reviewed(await reviewRuns.list());
  for (const [place, one] of [...wanted].sort(([, a], [, b]) => a.at - b.at)) {
    if (room <= 0) return;
    if (wanted.get(place) !== one) continue;
    starting = one;
    wanted.delete(place);
    const bot = await repoReviewers.find(one.botId);
    const project = bot && (await projectOf(one.projectId).catch(() => null));
    if (project && !taken.has(reviewRuns.keyOf(bot.id, one.pr.headRefOid)) && (await start({ ...one, project }, bot))) room--;
    starting = null;
    // Once it has a run of its own, or never will: gone from the queue.
    await keepQueue();
  }
}

/** Its run made at once (so it's never started twice), saying it's this app's, then the rest of it as it can be. False, a teammate's computer has it. */
async function start({ project, pr, task }: Asked & { project: Project }, bot: RepoReviewer): Promise<boolean> {
  const run: ReviewRun = {
    id: randomUUID(), reviewerId: bot.id, reviewer: bot.name, projectId: project.id, task, pr: { number: pr.number, title: pr.title, url: pr.url },
    commit: { sha: pr.headRefOid, subject: "" }, instructions: bot.instructions, review: { state: "running" }, at: Date.now(), chat: randomUUID(), app: thisApp,
  };
  // Not reached: reviewed all the same, on this computer's word alone.
  const claimed = await team.claim(run).catch(() => null);
  if (claimed === "taken") return false;
  const made: ReviewRun = { ...run, check: "asked", ...(claimed && { claimed: true as const }) };
  await reviewRuns.add(made);
  emit("state:changed");
  showBegun(made);
  const begun = begin({ project, pr, task }, run, bot)
    .catch((err: unknown) => console.error(`couldn't end the review of #${pr.number}:`, err))
    .finally(() => beginning.delete(run.id));
  beginning.set(run.id, begun);
  return true;
}

/** Its worktree checked out at the commit, its chat there told the pull request and its files, and its reply; if any of it fails, it's done. */
async function begin({ project, pr, task }: Pick<Asked, "pr" | "task"> & { project: Project }, run: ReviewRun, bot: RepoReviewer): Promise<void> {
  let worktree: Worktree | null = null;
  try {
    const range = await rangeOf(project.path, pr);
    const [files, subject] = await Promise.all([statOf(project.path, range), subjectOf(project.path, range.to)]);
    await reviewRuns.change(run.id, (r) => ({ ...r, from: range.from, commit: { sha: range.to, subject } }));
    worktree = await createWorktree(project.path, branchName(`review ${range.to.slice(0, 7)}`), reviewRuns.worktreesFolder(), { from: task ?? project.path, base: range.to, mode: await store.worktreeMode() });
    const changed = files ? `The files it changes:\n\n${files}\n\npr_diff shows its changes.` : "It changes no file.";
    const text = `Review pull request #${pr.number} (“${pr.title}”), into ${pr.baseRefName}, at ${range.to.slice(0, 7)}, against your instructions: your worktree is checked out at it. ${changed} End with finish_review.`;
    // Its bot's model, with its effort and fast mode; one with none of its own, what a new session starts with, as its page's picker shows.
    const own = bot.model ? { model: bot.model, ...(bot.effort && { effort: bot.effort }), ...(bot.fast && { fast: true as const }) } : newSettings(await aiSettings(), "main");
    const now = Date.now();
    const chat: Thread = { id: run.chat, projectId: run.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: `${run.reviewer} · #${pr.number}`, createdAt: now, updatedAt: now, reviewRun: run.id, ...own, autoApprove: false, messages: [appMessage(text, [], now)] };
    await store.saveThread(chat);
    if (repliesHeld()) throw new Error("You signed out before it started.");
    await reply(chat.id);
  } catch (err) {
    console.error(`couldn't review #${pr.number}:`, err);
    if (take(run)) await finish(run, worktree, noVerdict(messageOf(err), repliesHeld() ? undefined : "start"));
  }
}

/** No verdict, and why: only for this computer, never GitHub's or the team's, as an error can say what's private (a path, an account). */
const noVerdict = (why?: string, error?: "reply" | "start"): Review => ({ state: "none", ...(why && { why }), ...(error && { error }) });

/** The verdict its chat gave; else none, and why: its reply failed (a lost connection's raw words say little), or `otherwise`. */
function verdictOf(chat: Thread | null, otherwise?: string): Review {
  if (chat?.review && chat.review.state !== "running") return chat.review;
  if (chat?.failed?.offline) return noVerdict("Connection lost");
  return chat?.failed ? noVerdict(chat.failed.why, "reply") : noVerdict(otherwise);
}

const worktreeOf = (chat: Thread | null): Worktree | null => (chat?.worktreePath ? { path: chat.worktreePath, label: chat.worktreeLabel, branch: chat.worktreeLabel || null, isMain: false } : null);

/**
 * Done (its reply ended, it never started, or it's stopped), by what took it: its worktree gone, then its verdict, the one its chat
 * gave if it gave one, else `stopped` (canceled), else none, and why where its reply failed; then its comment, unless it was stopped. Till then it's going, so one
 * the app quits meanwhile is settled, its worktree with it, as it opens again.
 */
async function finish(run: ReviewRun, worktree: Worktree | null, stopped?: Review): Promise<void> {
  commenting.add(run.id);
  try {
    await settle(run, worktree, stopped);
  } finally {
    commenting.delete(run.id);
    void showEnds().catch((err: unknown) => console.error("Couldn't end a review's check:", err));
  }
}

async function settle(run: ReviewRun, worktree: Worktree | null, stopped?: Review): Promise<void> {
  const repo = (await store.projects()).find((p) => p.id === run.projectId)?.path;
  if (repo && worktree) await deleteWorktree(repo, worktree).catch((err: unknown) => console.error("couldn't remove a review's worktree:", err));
  const review = stopped ?? verdictOf(await store.thread(run.chat));
  const done = (await reviewRuns.change(run.id, (r) => ({ ...r, review, ended: Date.now() }))) ?? { ...run, review };
  emit("state:changed");
  const claimed = done.claimed === true;
  const others = (await reviewRuns.list()).filter((r) => r.reviewerId === run.reviewerId && r.id !== run.id && r.pr?.url === run.pr?.url);
  // One of a newer commit has said what it found already (Interrupt PR bots off): an older one's comment never goes over it.
  const passed = others.some((r) => r.at > run.at && r.comment && "id" in r.comment);
  if (gaveVerdict(review) && !passed) {
    const said = await comment(done, claimed, others);
    if (said) await reviewRuns.change(run.id, (r) => ({ ...r, comment: said }));
    emit("state:changed");
  } else if (claimed) await team.said(run.reviewerId, run.id, { status: review.state, ...("summary" in review && { summary: review.summary }), ...(isError(review) && { summary: COULD_NOT_RUN }), finished_at: new Date().toISOString() }).catch((err: unknown) => console.error("couldn't tell the team how a review ended:", err));
}

/** A review going, stopped once it's begun, unless it's ended meanwhile: its reply, then the rest of it (finish). */
async function stop(run: ReviewRun, verdict?: Review): Promise<void> {
  await beginning.get(run.id);
  if (!take(run)) return;
  await interrupt(run.chat);
  await finish(run, worktreeOf(await store.thread(run.chat)), verdict);
}

/** A review chat's reply ended: its review's done (unless it was stopped). Given, the next one's turn now; else at the next look. */
export async function prReviewEnded(threadId: string): Promise<void> {
  const chat = await store.thread(threadId);
  const run = chat?.reviewRun ? (await reviewRuns.list()).find((r) => r.id === chat.reviewRun) : undefined;
  if (!chat || run?.review.state !== "running" || !take(run)) return;
  await finish(run, worktreeOf(chat));
  void look();
}

/**
 * The reviews an app left going as it went (quit, or crashed), done: as the app starts, and as it looks. Another app with this
 * data folder open (an installed copy and a development build can share it) goes on with its own, so neither ends the
 * other's (the user's call, Dec 20); once one's gone, the other ends what it left. A run from before runs said whose app's,
 * as the app starts only.
 */
async function settleLeft(starting: boolean): Promise<void> {
  // Each app asked about once a look.
  const open = new Map<string, Promise<boolean>>();
  const isOpen = (app: AppProcess) => {
    const key = `${app.pid} ${app.since}`;
    const asking = open.get(key) ?? stillOpen(app);
    open.set(key, asking);
    return asking;
  };
  for (const run of await going()) {
    if (run.app ? await isOpen(run.app) : !starting) continue;
    const chat = await store.thread(run.chat);
    if (take(run)) await finish(run, worktreeOf(chat), verdictOf(chat, "Void closed before it finished."));
  }
}

/** A bot about to be deleted: none of its reviews left waiting, going, or a check saying so. Its team's rows go with it, and the app's checks are ended by them. */
export async function forgetBot(botId: string): Promise<void> {
  for (const [place, one] of wanted) if (one.botId === botId) wanted.delete(place);
  await keepQueue();
  const its = (await going()).filter((r) => r.reviewerId === botId && (!r.app || r.app.pid === thisApp.pid));
  await Promise.all(its.map((run) => stop(run, { state: "canceled", by: "you" })));
  // One done before whose check couldn't be ended yet, too. GitHub out of reach, it's deleted all the same.
  await Promise.race([showEnds(botId), delay(GONE_MS)]);
  if (its.length > 0) void look();
}

/** A session's folder deleted: what's asked for there forgotten, its reviews going stopped, and no longer said to be its. */
export async function forgetTask(task: string): Promise<void> {
  for (const [place, one] of wanted) if (one.task === task) wanted.delete(place);
  await keepQueue();
  const its = (await going()).filter((r) => r.task === task);
  await Promise.all(its.map((run) => stop(run, { state: "canceled" })));
  await reviewRuns.apart(task);
  if (its.length > 0) void look();
}
