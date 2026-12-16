import { gated, reviewsByClick, runs as actsAlone, settingValue, SHIP, SHIP_ASKS, type ShipRun, type ShipSettings, type ShipStage } from "../shared/ship";
import { isSideChat, SKILL_FROM, type Attachment, type PullRequestSummary, type SkillId, type Thread } from "../shared/types";
import { replyFailed, replyingThreads, specSent } from "./ai";
import { runningSubagents } from "./backgroundChats";
import { store } from "./data";
import { git } from "./git";
import { branchPullRequests, pullRequestChecks } from "./github";
import type { Handlers } from "./ipc";
import { userMessage } from "./messages";
import { headReviews, reviewClicked } from "./prReviews";
import { pendingRequests } from "./requests";
import { taskOf } from "./reviewers";
import { dropRun, menuOpened, pickMode, saveRun, setSetting, shipState, wakeRuns } from "./shipStore";
import { skillText } from "./skills";
import { loadState, stateChanged } from "./state";
import { branchRefs, defaultBranchOf, worktreeChanged } from "./status";

/**
 * What ships a task's work by itself (docs/design.md, Ship button), on this computer: a run of the mode picked for each task
 * whose agents have just finished (or whose button was clicked), kept in ship.json. Each look, a run whose task is idle takes
 * its next step by asking the task's own agent in its chat, as the user would: commit what isn't, open the pull request,
 * push, fix what the project's reviewers here and the pull request's checks fail (Max loops times at most), then push or
 * merge once nothing fails (or anyway). One that can't go on stops, saying why, till its work moves on (a new commit), its
 * button's clicked, or its agent's written to again. Nothing's asked twice of the same commit, and nothing on the default
 * branch.
 */
const EVERY = Number(process.env.VOID_SHIP_EVERY) || 5000;
/** A pull request just opened or pushed to has no checks for a moment: none listed isn't none coming till this long after. */
const GRACE = EVERY * 6;
/** A branch's pull requests and checks, asked GitHub for again only this long after. */
const ASK_GITHUB_EVERY = EVERY * 2;

type Ask = "commit" | "open" | "push" | "fix" | "ship";
type Checks = Awaited<ReturnType<typeof pullRequestChecks>>;
/** What each run's asked at its commit as it is: none asked twice of one commit. */
const memos = new Map<string, { head: string; asks: Ask[] }>();
/** The tasks asked something whose agent hasn't answered yet: that reply ending is the run's own, not new work. */
const asked = new Set<string>();
/**
 * The tasks whose agents have just finished (or whose button was just clicked): only then is what isn't committed theirs
 * to commit. Lines changed later, while the run waits, are the user's at work: left as they are, out of what's shipped.
 */
const fresh = new Set<string>();
/** When each task's commit was first seen as it is; its branch's pull requests and its checks as GitHub last said. */
const seen = new Map<string, { head: string; at: number }>();
const prsOf = new Map<string, { at: number; prs: PullRequestSummary[] }>();
const checked = new Map<string, { at: number; checks: Checks }>();

/** Where a run's task stands. */
interface Place {
  repo: string;
  root: Thread;
  head: string;
  /** Lines not committed. */
  dirty: boolean;
  /** Commits of its own, not in the default branch. */
  ahead: boolean;
  /** Commits on its agents' branches not merged into it yet. */
  agentsWork: boolean;
  /** Origin has its branch as it is here. */
  pushed: boolean;
  /** Its branch's pull request, open or merged. */
  pr: PullRequestSummary | undefined;
  /** Its agents at work, or waiting on the user. */
  busy: boolean;
  /** The branch its pull request goes into (its project's Merge into). */
  base: string;
}

type Next = { do: "done" } | { do: "wait"; stage: ShipStage } | { do: "stop"; why: string } | { do: "ask"; ask: Ask; stage: ShipStage; text: string; skills: SkillId[] };
const DONE: Next = { do: "done" };
const stop = (why: string): Next => ({ do: "stop", why });

/** The run's task as it is now: its repository, chats and Swarm Manager, its branch and the default one; null if it's gone, on the default branch, or has no origin. */
async function taskAt(run: ShipRun) {
  const project = (await store.projects()).find((p) => p.id === run.projectId && !p.removedAt);
  const chat = (await store.threads()).find((t) => t.worktreePath === run.worktree && !t.role && !t.archivedAt && !t.reviewRun && !isSideChat(t));
  const found = chat && (await taskOf(chat));
  if (!project?.path || !found?.root || found.task !== run.worktree) return null;
  const repo = project.path;
  const [branch, base, origin] = await Promise.all([
    git(run.worktree, "symbolic-ref", "--short", "HEAD").then((out) => out.trim(), () => ""),
    defaultBranchOf(repo),
    git(repo, "remote", "get-url", "origin").then((out) => out.trim(), () => ""),
  ]);
  // Never the default branch: nothing's committed or pushed there unasked.
  if (!branch || !base || branch === base || !origin) return null;
  return { repo, root: found.root, chats: found.chats, branch, base };
}

function busyIn(chats: Thread[]): boolean {
  const going = new Set(replyingThreads());
  const waiting = new Set(pendingRequests().map((r) => r.threadId));
  const subagents = runningSubagents();
  return chats.some((c) => going.has(c.id) || waiting.has(c.id) || (subagents[c.id] ?? 0) > 0);
}

/** Whether it has commits of its own (the default branch, here or on origin, hasn't them), and whether its agents' branches have commits it hasn't. */
async function workOf({ repo, worktree, head, bases, agents }: { repo: string; worktree: string; head: string; bases: string[]; agents: string[] }) {
  const ahead = await git(worktree, "rev-list", "--count", head, "--not", ...bases, "--").then((out) => Number(out.trim()) > 0, () => false);
  const unmerged = await Promise.all(agents.map((dir) => git(dir, "rev-parse", "HEAD").then((sha) => git(repo, "merge-base", "--is-ancestor", sha.trim(), head).then(() => false, () => true), () => false)));
  return { ahead, agentsWork: unmerged.includes(true) };
}

/** A branch's pull requests, asked of GitHub again once they're old (or a reply's ended since: it may have opened one). */
async function pullRequestsOf(worktree: string, repo: string, branch: string): Promise<PullRequestSummary[]> {
  const kept = prsOf.get(worktree);
  if (kept && Date.now() - kept.at < ASK_GITHUB_EVERY) return kept.prs;
  const prs = (await branchPullRequests(repo, branch)) ?? [];
  prsOf.set(worktree, { at: Date.now(), prs });
  return prs;
}

/** Where a run's task stands: looked at every few seconds, its status never taking git's lock (the agent's commit may be going). */
async function placeOf(run: ShipRun): Promise<Place | null> {
  const task = await taskAt(run);
  if (!task) return null;
  const { repo, branch, base, chats } = task;
  const pr = SHIP[run.mode].kind === "pr";
  const [refs, status, prs] = await Promise.all([branchRefs(repo), git(run.worktree, "--no-optional-locks", "status", "--porcelain").catch(() => ""), pr ? pullRequestsOf(run.worktree, repo, branch) : []]);
  const head = refs.get(`refs/heads/${branch}`);
  if (!head) return null;
  const bases = [`refs/heads/${base}`, `refs/remotes/origin/${base}`].filter((ref) => refs.has(ref));
  const agents = [...new Set(chats.flatMap((c) => (c.worktreePath && c.worktreePath !== run.worktree ? [c.worktreePath] : [])))];
  const work = await workOf({ repo, worktree: run.worktree, head, bases, agents });
  return { repo, root: task.root, head, dirty: status.trim() !== "", ...work, pushed: refs.get(`refs/remotes/origin/${branch}`) === head, pr: prs.find((p) => p.state !== "CLOSED"), busy: busyIn(chats), base };
}

/** Its pull request's checks: asked of GitHub again once they're old, or it has a new commit. */
async function checksOf(worktree: string, repo: string, number: number, head: string): Promise<Checks> {
  const kept = checked.get(worktree);
  if (kept && seen.get(worktree)?.head === head && Date.now() - kept.at < ASK_GITHUB_EVERY) return kept.checks;
  const checks = await pullRequestChecks(repo, number);
  checked.set(worktree, { at: Date.now(), checks });
  return checks;
}

/** What fails now: what the project's reviewers here found in its newest commit and, with a pull request, its checks that failed. */
interface Failures {
  going: boolean;
  /** Whether the project has reviewers here that review its newest commit (none: nothing's reviewed). */
  reviewed: boolean;
  /** Each failed review: its reviewer, what it found. */
  reviews: string[];
  /** The checks that failed, by name. */
  checks: string[];
}

async function failuresOf(run: ShipRun, at: Place): Promise<Failures> {
  const local = await headReviews(run.projectId, run.worktree);
  const reviews = local.failed.map((r) => `${r.reviewer}: ${r.summary}${r.critique ? `\n\n${r.critique}` : ""}`);
  const reviewed = local.commit !== null;
  if (SHIP[run.mode].kind !== "pr" || !at.pr) return { going: local.going, reviewed, reviews, checks: [] };
  const checks = await checksOf(run.worktree, at.repo, at.pr.number, at.head);
  if (seen.get(run.worktree)?.head !== at.head) seen.set(run.worktree, { head: at.head, at: Date.now() });
  const fresh = Date.now() - (seen.get(run.worktree)?.at ?? 0) < GRACE;
  if (!checks) return { going: local.going, reviewed, reviews, checks: [] };
  return { going: local.going || checks.going || (checks.count === 0 && fresh), reviewed, reviews, checks: checks.failed };
}

/** How its reviews (and a pull request's checks) went, as its button's tooltip says it once they're done and its last step's yours. */
function reviewsWent({ reviews, checks, reviewed }: Failures): string {
  if (reviews.length + checks.length > 0) return stillFails(reviews.length, checks.length);
  return reviewed ? "Reviews passed" : "No reviewers";
}

/** Why it stopped, what still fails. */
function stillFails(reviews: number, checks: number): string {
  if (checks === 0) return reviews === 1 ? "A review still fails" : "Reviews still fail";
  if (reviews === 0) return checks === 1 ? "A check still fails" : "Checks still fail";
  return "Reviews and checks still fail";
}

/** The pull request there and its branch pushed, for a mode that makes one: what's next till they are, else null. */
function opened(run: ShipRun, at: Place, again: (ask: Ask) => boolean): Next | null {
  if (SHIP[run.mode].kind !== "pr") return null;
  if (!at.pr) {
    // Create PR's is asked by its button's click: a run begun by it waits for that one, any other is done.
    if (run.mode === "pr") return again("open") ? stop("The pull request was not opened") : DONE;
    return again("open") ? stop("The pull request was not opened") : { do: "ask", ask: "open", stage: "opening", text: SHIP_ASKS.open(at.agentsWork, at.base), skills: ["create-pr"] };
  }
  if (at.pushed && !at.agentsWork) return null;
  const text = at.agentsWork ? SHIP_ASKS.push(true) : "Push this branch, so its pull request has its commits.";
  return again("push") ? stop("Commits not pushed") : { do: "ask", ask: "push", stage: "pushing", text, skills: ["push"] };
}

/** What fails, fixed (once a commit, Max loops times at most); else, where its last step waits for everything to pass, it stops. */
function fixed(run: ShipRun, { reviews, checks }: Failures, settings: ShipSettings, again: (ask: Ask) => boolean): Next | null {
  if (reviews.length + checks.length === 0) return null;
  if (settings.fix && run.rounds < settings.loops && !again("fix")) {
    const found = [...reviews, ...(checks.length > 0 ? [`These checks failed on the pull request: ${checks.join(", ")}. Read what they said with gh.`] : [])];
    const then = SHIP[run.mode].kind === "pr" ? "commit and push" : "commit";
    const text = `Reviews found problems (round ${run.rounds + 1} of ${settings.loops})\n\n${found.join("\n\n")}\n\nFix them, then ${then}.`;
    return { do: "ask", ask: "fix", stage: "fixing", text, skills: [] };
  }
  if (gated(run.mode) && !settings.anyway) return stop(stillFails(reviews.length, checks.length));
  return null;
}

/** Its last step, taken by itself: pushed, or its pull request merged. */
function shipped(run: ShipRun, at: Place, again: (ask: Ask) => boolean): Next {
  if (SHIP[run.mode].kind === "push") return again("ship") ? stop("Not pushed") : { do: "ask", ask: "ship", stage: "shipping", text: SHIP_ASKS.push(at.agentsWork), skills: ["push"] };
  return again("ship") ? stop("Not merged") : { do: "ask", ask: "ship", stage: "shipping", text: SHIP_ASKS.merge(at.pr?.number ?? 0), skills: ["merge-pr"] };
}

/** Its reviews (and checks) waited on; what fails, fixed; then its last step, where the mode takes it. */
async function reviewed(run: ShipRun, at: Place, settings: ShipSettings, again: (ask: Ask) => boolean): Promise<Next> {
  // Manual push: its commit's reviewed only as your click asks (that click began this run).
  if (reviewsByClick(run.mode)) reviewClicked(at.head);
  const found = await failuresOf(run, at);
  if (found.going) return { do: "wait", stage: "reviewing" };
  const fixing = fixed(run, found, settings, again);
  if (fixing) return fixing;
  if (gated(run.mode)) return shipped(run, at, again);
  // Auto-review's push and Auto-PR's merge are yours: it waits for your click (its button the step by hand again), saying
  // how its reviews (and checks) went; till then, its tag.
  return stop(reviewsWent(found));
}

/** Nothing left to ship: its pull request merged, or nothing it has isn't where it goes. */
function shipless(run: ShipRun, at: Place): boolean {
  const { kind } = SHIP[run.mode];
  if (kind === "pr" && at.pr?.state === "MERGED") return true;
  if (at.dirty || at.agentsWork) return false;
  return !at.ahead || (kind === "push" && at.pushed);
}

async function decide(run: ShipRun, at: Place, settings: ShipSettings): Promise<Next> {
  const { auto } = SHIP[run.mode];
  const memo = memos.get(run.worktree);
  const again = (ask: Ask) => memo?.head === at.head && memo.asks.includes(ask);
  if (shipless(run, at)) return DONE;
  if (replyFailed(at.root.id)) return stop("The reply failed");
  // A run your click began (Manual push's Review) goes once: stopped, new work (a newer commit) waits for your click again.
  if (!auto && run.stage === "stopped" && run.head !== at.head) return DONE;
  // What isn't committed is no reviewer's to review: a run (begun by itself, or by your click) has it committed first.
  if (at.dirty) return again("commit") ? stop("Changes not committed") : { do: "ask", ask: "commit", stage: "committing", text: SHIP_ASKS.commit, skills: [] };
  return opened(run, at, again) ?? reviewed(run, at, settings, again);
}

/** Says `text` in the chat as the user, the skills it follows attached as files (as its button attaches them), and has it replied to. */
async function ask(threadId: string, text: string, skills: SkillId[]): Promise<void> {
  const files = await Promise.all(
    skills.map(async (id): Promise<Attachment> => ({ type: "file", mediaType: "text/markdown", filename: `${id}.md`, url: `data:text/markdown;base64,${Buffer.from(await skillText(id)).toString("base64")}`, from: SKILL_FROM })),
  );
  const sent = await store.update(threadId, (thread) => {
    const now = Date.now();
    const message = userMessage(text, files, now, thread.messages);
    thread.messages.push(message);
    thread.updatedAt = now;
    return message;
  });
  await specSent(threadId, sent);
}

/** A run moved: the page's told, and reads its task's status again (its button follows it, in a window not shown too). */
function changed(worktree: string): void {
  stateChanged();
  worktreeChanged(worktree);
}

const forget = (worktree: string) => {
  for (const kept of [memos, seen, checked, prsOf]) kept.delete(worktree);
  asked.delete(worktree);
  fresh.delete(worktree);
};

async function drop(worktree: string): Promise<void> {
  forget(worktree);
  await dropRun(worktree);
  changed(worktree);
}

/** As it goes on: no reason it stopped, nor the commit it stopped at. */
const going = ({ why: _why, head: _head, ...run }: ShipRun, stage: ShipStage, rounds: number): ShipRun => ({ ...run, stage, rounds });

/** A run's next step, if its task is idle: taken, or waited for; done, it's gone. Stopped, it waits for you till its work moves on. */
async function step(run: ShipRun): Promise<void> {
  const place = await placeOf(run);
  if (!place) return drop(run.worktree);
  if (place.busy) return;
  const justDone = fresh.delete(run.worktree);
  const at = { ...place, dirty: place.dirty && justDone };
  const next = await decide(run, at, (await shipState()).settings[run.mode]);
  if (next.do === "done") return drop(run.worktree);
  if (run.stage === "stopped" && run.head === at.head) return;
  if (next.do === "wait" && next.stage === run.stage) return;
  if (next.do !== "ask") {
    await saveRun(next.do === "stop" ? { ...going(run, "stopped", run.rounds), why: next.why, head: at.head } : going(run, next.stage, run.rounds));
    return changed(run.worktree);
  }
  const memo = memos.get(run.worktree);
  memos.set(run.worktree, { head: at.head, asks: [...(memo?.head === at.head ? memo.asks : []), next.ask] });
  asked.add(run.worktree);
  await saveRun(going(run, next.stage, run.rounds + (next.ask === "fix" ? 1 : 0)));
  await ask(at.root.id, next.text, next.skills);
  changed(run.worktree);
}

/** Looks asked for, and whether one's going. */
let looks = 0;
let looking = false;
/** Every run, a step each, one after another; asked for meanwhile, once more after. */
async function look(): Promise<void> {
  looks++;
  if (looking) return;
  looking = true;
  try {
    for (let done = 0; done < looks; ) {
      done = looks;
      for (const run of Object.values((await shipState()).runs)) await step(run).catch((err: unknown) => console.error(`couldn't ship ${run.worktree}:`, err));
    }
  } finally {
    looking = false;
  }
}

/** From now on, the runs left from before too. */
export function watchShipping(): void {
  setInterval(() => void look(), EVERY);
}

async function begin(run: ShipRun): Promise<void> {
  await saveRun(run);
  changed(run.worktree);
  void look();
}

/**
 * A chat's reply ended. One the run asked for is the run's own: it goes on at once. Any other is new work: in a mode that
 * does something by itself, the task's run starts (or starts over, its rounds too).
 */
export async function replyEnded(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  const found = thread && !thread.reviewRun && thread.role !== "reviewer" ? await taskOf(thread) : null;
  if (!thread?.projectId || !found?.root) return;
  const { task } = found;
  // It may have opened a pull request.
  prsOf.delete(task);
  if (asked.has(task)) {
    if (thread.id === found.root.id) asked.delete(task);
    fresh.add(task);
    return void look();
  }
  const { mode, runs } = await shipState();
  const run: ShipRun = { worktree: task, projectId: thread.projectId, mode, stage: "reviewing", rounds: 0 };
  if (!actsAlone(mode) || !(await placeOf(run))) return runs[task] ? drop(task) : undefined;
  forget(task);
  fresh.add(task);
  await begin(run);
}

/** The page's asks, one at a time in the order they came: a mode picked, then its run begun, never the other way round. */
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const done = queue.then(work, work);
  queue = done.catch(() => {});
  return done;
}

export const shipHandlers = {
  shipMenuOpened: async () => {
    await menuOpened();
    return loadState();
  },
  setShipMode: (mode) =>
    inOrder(async () => {
      for (const worktree of Object.keys((await shipState()).runs)) forget(worktree);
      await pickMode(mode);
      return loadState();
    }),
  setShipSetting: (mode, key, value) =>
    inOrder(async () => {
      const kept = settingValue(key, value);
      if (kept === null) throw new Error(`${key} can't be ${String(value)}.`);
      await setSetting(mode, key, kept);
      await wakeRuns(mode);
      void look();
      return loadState();
    }),
  // Its button clicked in a mode that goes by itself (or shown idle with no run): its run starts now, what isn't committed its
  // agent's. `opening`: the click just asked for its pull request (Create PR), so the run waits for that reply rather than
  // ask again.
  startShipping: (projectId, worktree, opening) =>
    inOrder(async () => {
      forget(worktree);
      if (opening) asked.add(worktree);
      else fresh.add(worktree);
      const { mode } = await shipState();
      if (opening) memos.set(worktree, { head: (await git(worktree, "rev-parse", "HEAD").catch(() => "")).trim(), asks: ["open"] });
      await begin({ worktree, projectId, mode, stage: opening ? "opening" : "reviewing", rounds: 0 });
      return loadState();
    }),
  // Its button clicked where the click itself takes the step (Push, Merge PR, or one a stopped run would have): its run's done.
  stopShipping: (worktree) =>
    inOrder(async () => {
      await drop(worktree);
      return loadState();
    }),
} satisfies Partial<Handlers>;
