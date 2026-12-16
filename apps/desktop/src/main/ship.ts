import type { FileUIPart } from "ai";
import { atWork } from "../shared/kanban";
import { gated, held, nextStep, roundsOf, roundsOut, SHIP, SHIP_ASKS, STEP_NAMES, STEPS, settingValue, yours, type ShipMarks, type ShipMode, type ShipSettings, type ShipWork, type TakenStep } from "../shared/ship";
import { isSideChat, type PullRequestSummary, type SkillId, type Thread } from "../shared/types";
import { replyingThreads, specSent } from "./ai";
import { store } from "./data";
import { git } from "./git";
import { branchPullRequests, forgetPullRequests } from "./github";
import type { Handlers } from "./ipc";
import { userMessage } from "./messages";
import * as repoReviewers from "./repoReviewers";
import { pendingRequests } from "./requests";
import { roundOver, startRound } from "./reviewLoop";
import { taskOf } from "./reviewers";
import { goOnPastMerge } from "./taskLife";
import { markTask, menuOpened, pickMode, setSetting, shipState } from "./shipStore";
import { skillText } from "./skills";
import { loadState, stateChanged } from "./state";
import { branchRefs, defaultBranchOf, workSign, worktreeChanged } from "./status";
import { runningSubagents } from "./tasks";

/**
 * The green button's steps taken by themselves (docs/design.md, Ship button): in a mode that goes by itself, once a task's
 * turn's over (its agents all done), its next step that isn't yours to click is taken. Review is a round of all its reviewers
 * (reviewLoop.ts), what fails sent back to its swarm, and again once its turn's over, as Fix failures and Max loops say; your
 * click on Review takes one too. Push, Create PR and Merge are asked of its Swarm Manager in its chat, in the words your
 * click says, a last step taken by itself only once its reviews pass (or anyway). Kept: the step last asked (one asked by
 * itself never twice at one commit) and whether its turn's over, its last round, and the work its Review was done or
 * skipped for.
 */

/** A branch's pull requests, asked of GitHub again only this long after (or once a reply's ended: it may have opened one). */
const ASK_GITHUB_EVERY = 10_000;
const prsOf = new Map<string, { at: number; prs: PullRequestSummary[] }>();

/**
 * What changes a task's marks, one at a time in the order it came: the page's asks (a mode picked, a step clicked, a task shown
 * idle) and a turn over, so a step's never asked twice at one commit by two at once.
 */
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const done = queue.then(work, work);
  queue = done.catch(() => {});
  return done;
}

type Task = { repo: string; root: Thread; chats: Thread[]; branch: string; base: string; projectId: string; origin: boolean };

/** The task at a worktree as it is now: its repository, chats and Swarm Manager, its branch and the default one, and whether it has an origin; null if it's gone or on the default branch. */
async function taskAt(worktree: string, projectId: string): Promise<Task | null> {
  const project = (await store.projects()).find((p) => p.id === projectId && !p.removedAt);
  const chat = (await store.threads()).find((t) => t.worktreePath === worktree && !t.role && !t.archivedAt && !t.reviewRun && !isSideChat(t));
  const found = chat && (await taskOf(chat));
  if (!project?.path || !found?.root || found.task !== worktree) return null;
  const repo = project.path;
  const [branch, base, origin] = await Promise.all([
    git(worktree, "symbolic-ref", "--short", "HEAD").then((out) => out.trim(), () => ""),
    defaultBranchOf(repo),
    git(repo, "remote", "get-url", "origin").then((out) => out.trim(), () => ""),
  ]);
  // Never the default branch: nothing's committed or pushed there unasked.
  if (!branch || !base || branch === base) return null;
  return { repo, root: found.root, chats: found.chats, branch, base, projectId, origin: origin !== "" };
}

/** Its turn's not over (shared/kanban.ts atWork): the page's button waits for the same. */
const busyIn = (chats: Thread[]): boolean => atWork(chats, { replying: new Set(replyingThreads()), requests: pendingRequests(), subagents: runningSubagents() });

async function pullRequestsOf(worktree: string, repo: string, branch: string): Promise<PullRequestSummary[]> {
  const kept = prsOf.get(worktree);
  if (kept && Date.now() - kept.at < ASK_GITHUB_EVERY) return kept.prs;
  const prs = (await branchPullRequests(repo, branch)) ?? [];
  prsOf.set(worktree, { at: Date.now(), prs });
  return prs;
}

/** Whether its agents' branches have commits it hasn't: they're merged in as it's pushed or made a pull request of. */
async function agentsWorkIn(worktree: string, { repo, chats }: Task, head: string): Promise<boolean> {
  const dirs = [...new Set(chats.flatMap((c) => (c.worktreePath && c.worktreePath !== worktree ? [c.worktreePath] : [])))];
  const unmerged = await Promise.all(dirs.map((dir) => git(dir, "rev-parse", "HEAD").then((sha) => git(repo, "merge-base", "--is-ancestor", sha.trim(), head).then(() => false, () => true), () => false)));
  return unmerged.includes(true);
}

/** The task's work, as its next step's read from it (the page reads it from the task's status the same way), and its agents' work. */
async function workAt(worktree: string, at: Task): Promise<ShipWork & { agents: boolean }> {
  const [refs, status, prs, bots, sign] = await Promise.all([branchRefs(at.repo), git(worktree, "status", "--porcelain").catch(() => ""), pullRequestsOf(worktree, at.repo, at.branch), repoReviewers.localOf(at.projectId), workSign(worktree)]);
  const head = refs.get(`refs/heads/${at.branch}`) ?? null;
  const bases = [`refs/heads/${at.base}`, `refs/remotes/origin/${at.base}`].filter((ref) => refs.has(ref));
  const ahead = head !== null && (await git(worktree, "rev-list", "--count", head, "--not", ...bases, "--").then((out) => Number(out.trim()) > 0, () => false));
  const agents = head !== null && (await agentsWorkIn(worktree, at, head));
  const pr = prs.find((p) => p.headRefName === at.branch && p.state !== "CLOSED");
  const dirty = status.trim() !== "";
  return {
    dirty,
    unpushed: ahead && refs.get(`refs/remotes/origin/${at.branch}`) !== head,
    changed: dirty || ahead || agents,
    open: pr?.state === "OPEN" ? { number: pr.number } : null,
    merged: pr?.state === "MERGED",
    // Someone a round asks: its project's reviewers, its reviewer agents (those of its pull request once it's open).
    reviewers: bots.length > 0 || at.chats.some((c) => c.role === "reviewer" && !c.cloudBot && (c.reviewWhen !== "pr" || pr?.state === "OPEN")),
    head,
    sign: head === null ? null : sign,
    agents,
  };
}

/** What a step asked by itself says, and the skills it follows: the words of your click on it (ShipButton's act). */
function askOf(step: Exclude<TakenStep, "review">, work: ShipWork & { agents: boolean }, base: string): { text: string; skills: SkillId[] } {
  if (step === "push") return { text: SHIP_ASKS.push(work.agents), skills: ["push"] };
  if (step === "pr") return { text: SHIP_ASKS.open(work.agents, base), skills: ["create-pr"] };
  return { text: SHIP_ASKS.merge(work.open?.number ?? 0), skills: ["merge-pr"] };
}

/** Says `text` in the chat as the user, the skills it follows attached as files (as its button attaches them), and has it replied to. */
async function ask(threadId: string, text: string, skills: SkillId[]): Promise<void> {
  const files = await Promise.all(
    skills.map(async (id): Promise<FileUIPart> => ({ type: "file", mediaType: "text/markdown", filename: `${id}.md`, url: `data:text/markdown;base64,${Buffer.from(await skillText(id)).toString("base64")}` })),
  );
  const sent = await store.update(threadId, (thread) => {
    const now = Date.now();
    const message = userMessage(text, files, now, thread.messages);
    thread.messages.push(message);
    thread.updatedAt = now;
    return message;
  });
  specSent(threadId, sent);
}

/** A task's marks changed: the page's told, and reads its task's status again (its button follows it, in a window not shown too). */
function changed(worktree: string): void {
  stateChanged();
  worktreeChanged(worktree);
}

/**
 * The task's turn over (its agents all done, no round going): its next step taken, as the mode says. Review: a round, by
 * itself in a mode that goes by itself (till it's had its rounds: then it's yours), or as your click asked it. Another step:
 * asked of its Swarm Manager by itself, unless it's yours to click, held (its reviews failed, Push anyway off), or asked at
 * this commit already, by itself or by your click (its swarm didn't take it: then it's the button's, yours).
 */
async function goOn(worktree: string, projectId: string): Promise<void> {
  const { mode, settings, marks } = await shipState();
  const at = await taskAt(worktree, projectId);
  const mark = marks[worktree];
  if (!at || busyIn(at.chats) || mark?.round?.going) return;
  const work = await workAt(worktree, at);
  // Merged: the task goes on past it now, on a new branch off its base as it is now (0 changes, the repo as it is), the
  // repository's pull requests read again first (a minute's list would still have it open).
  if (work.merged) {
    forgetPullRequests();
    await goOnPastMerge(at.root.id);
    return changed(worktree);
  }
  const step = nextStep(mode, work, mark);
  const seen = { mode, settings: settings[mode], mark, work };
  if (step === "review") return review(worktree, projectId, seen);
  if (!step || !at.origin || !byItself(step, seen)) return;
  const said = askOf(step, work, at.base);
  await markTask(worktree, (m) => ({ ...m, asked: { step, head: work.head ?? "", by: "itself" } }));
  await ask(at.root.id, said.text, said.skills);
  changed(worktree);
}

type Seen = { mode: ShipMode; settings: ShipSettings; mark: ShipMarks | undefined; work: ShipWork };

/** Review: its round, by itself in a mode that goes by itself (till it's had its rounds: then it's yours), or as your click asked it. */
async function review(worktree: string, projectId: string, { mode, settings, mark, work }: Seen): Promise<void> {
  const clicked = mark?.asked?.step === "review" && !mark.asked.over;
  if (!clicked && (yours(mode, "review") || roundsOut(mode, settings, mark))) return;
  if (clicked) await markTask(worktree, (m) => ({ ...m, ...(m.asked && { asked: { ...m.asked, over: true as const } }) }));
  // Your click's round says what fails; one taken by itself, as its mode's Fix failures says.
  if (await startRound(worktree, projectId, { settings: clicked ? null : settings, pr: work.open !== null })) changed(worktree);
}

/** Push, Create PR or Merge taken by itself now: a mode that goes by itself, not yours, not held, not asked at this commit already. */
function byItself(step: Exclude<TakenStep, "review">, { mode, settings, mark, work }: Seen): boolean {
  const last = mark?.asked;
  return SHIP[mode].auto && !yours(mode, step) && !held(mode, settings, work, mark) && !(last?.step === step && last.head === (work.head ?? ""));
}

/** The project a task's in, by its Swarm Manager. */
const projectOf = async (worktree: string): Promise<string | null> => (await store.threads()).find((t) => t.worktreePath === worktree && !t.role && !t.reviewRun && !isSideChat(t))?.projectId ?? null;

/** How often rounds going are looked at: one the app quit during (its reviewers' replies gone), or waiting on its project's reviewers too long. */
const ROUNDS_EVERY = 60_000;

/** From now on (and now): each task's round going looked at every so often, over once its reviewers are all done or it's waited too long. */
export function watchRounds(): void {
  const look = async () => {
    for (const [task, mark] of Object.entries((await shipState()).marks)) if (mark.round?.going) await reviewEnded(task);
  };
  void look().catch((err: unknown) => console.error("couldn't look at review rounds:", err));
  setInterval(() => void look().catch((err: unknown) => console.error("couldn't look at review rounds:", err)), ROUNDS_EVERY);
}

/** A reviewer's reply ended, or a project reviewer's verdict came: the task's round may be over, and then its next step's taken. */
export function reviewEnded(task: string): Promise<void> {
  return inOrder(async () => {
    const projectId = await projectOf(task);
    if (!projectId || !(await roundOver(task, projectId))) return;
    changed(task);
    await goOn(task, projectId);
  });
}

/** The commit a task's branch is at. */
const headOf = (worktree: string): Promise<string> => git(worktree, "rev-parse", "HEAD").then((out) => out.trim(), () => "");

/**
 * A chat's reply ended. A reviewer agent's: its task's round may be over. Another of the task's, the last of its agents at
 * work: its turn's over, so the step it was asked is done (a Review's, once its round's begun), and its next's taken, as the
 * mode says.
 */
export async function replyEnded(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  const found = thread && !thread.reviewRun ? await taskOf(thread) : null;
  if (!thread?.projectId || !found?.root) return;
  const { task } = found;
  if (thread.role === "reviewer") return reviewEnded(task);
  const { projectId } = thread;
  // It may have opened a pull request.
  prsOf.delete(task);
  await inOrder(async () => {
    const at = await taskAt(task, projectId);
    if (!at || busyIn(at.chats)) return;
    const asked = (await shipState()).marks[task]?.asked;
    if (asked && !asked.over && asked.step !== "review") {
      await markTask(task, (m) => ({ ...m, ...(m.asked && { asked: { ...m.asked, over: true as const } }) }));
      changed(task);
    }
    // A round whose reviewers all ended as its swarm worked: over now.
    if (await roundOver(task, projectId)) changed(task);
    await goOn(task, projectId);
  });
}

/** What the Swarm Manager's told of the button (agent/index.ts): its mode, its steps and who takes each, its settings, its last round, a Review skipped. */
export async function shipLines(worktree: string | null): Promise<string[]> {
  if (!worktree) return [];
  const { mode, settings, marks } = await shipState();
  const steps = STEPS[SHIP[mode].kind];
  const names = (list: TakenStep[]) => list.map((s) => STEP_NAMES[s]).join(", then ");
  const byItself = steps.filter((s) => !yours(mode, s));
  const set = settings[mode];
  const mark = marks[worktree];
  const sign = await workSign(worktree);
  return [
    `This task's work is shipped with the green button over the user's input box, in the mode they picked, ${SHIP[mode].name} (${SHIP[mode].description}): after your work, ${names(steps)}.`,
    byItself.length > 0 ? `${names(byItself)}: taken by the app as soon as your turn's over (your agents all done); the rest the user clicks.` : "The user clicks each step.",
    "Review is the app's: a round of all your reviewers (your reviewer agents, given your work, and the project's reviewers, given your newest commit); what fails comes to you as a message. Commit your work before your turn ends: the project's reviewers review commits.",
    SHIP[mode].auto && set.fix
      ? `Fix failures is on: fix what a round finds, and commit; once your turn's over it's reviewed again, ${roundsOf(set)} rounds at most.`
      : "What a round finds, say; don't fix it unless the user asks.",
    ...gateLines(mode, set),
    ...roundLines(mark, sign),
    "Push, Create PR and Merge come to you as the user's words (the button's).",
    // In a Manual mode reviews are the user's click: none run unasked, the swarm's own run_reviewers included.
    yours(mode, "review")
      ? "Reviews are the user's to start here (the button's Review): don't run your reviewers yourself (run_reviewers) unless the user asks you to."
      : "You can run your reviewers yourself too (run_reviewers), whenever you want them.",
  ];
}

/** Its last step's wait, in the two that take it themselves: for the reviews to pass, or none (anyway). */
function gateLines(mode: ShipMode, settings: ShipSettings): string[] {
  if (!gated(mode)) return [];
  const last = STEP_NAMES[STEPS[SHIP[mode].kind].at(-1) ?? "push"];
  return [settings.anyway ? `${last} is asked of you whatever the reviews say (anyway is on).` : `${last} is asked of you only once the reviews pass.`];
}

/** Its last round, for its work as it is now (passed, or who failed it); its Review skipped for it. */
function roundLines(mark: ShipMarks | undefined, sign: string): string[] {
  const round = mark?.round && !mark.round.going && mark.reviewed === sign ? mark.round : null;
  const failed = round?.failed ?? [];
  const said = round
    ? [failed.length > 0 ? `The last round (${round.n}) failed your work as it is now: ${failed.join(", ")}. Don't push or merge while it does, unless the user tells you to anyway.` : "The last round passed your work as it is now."]
    : [];
  return [...said, ...(mark?.skipped === sign ? ["The user skipped Review for your work as it is now."] : [])];
}

export const shipHandlers = {
  shipMenuOpened: async () => {
    await menuOpened();
    return loadState();
  },
  setShipMode: (mode) =>
    inOrder(async () => {
      await pickMode(mode);
      return loadState();
    }),
  setShipSetting: (mode, key, value) =>
    inOrder(async () => {
      const kept = settingValue(key, value);
      if (kept === null) throw new Error(`${key} can't be ${String(value)}.`);
      await setSetting(mode, key, kept);
      return loadState();
    }),
  // Its button clicked: kept as the step last asked, its turn going. Review: its round, now, or once its swarm's turn's over;
  // another step, the page asked it of the task's Swarm Manager (as you'd ask it, GitHub connected first for a pull request's).
  shipAsked: (worktree, step) =>
    inOrder(async () => {
      const head = await headOf(worktree);
      await markTask(worktree, (m) => ({ ...m, asked: { step, head, by: "you" } }));
      const projectId = step === "review" ? await projectOf(worktree) : null;
      if (projectId) await goOn(worktree, projectId);
      changed(worktree);
      return loadState();
    }),
  // Review skipped (its Skip), for the work as it is: its next step, the one after (taken by itself, as the mode says).
  skipReview: (worktree) =>
    inOrder(async () => {
      const sign = await workSign(worktree);
      await markTask(worktree, (m) => ({ ...m, skipped: sign }));
      const projectId = await projectOf(worktree);
      if (projectId) await goOn(worktree, projectId);
      changed(worktree);
      return loadState();
    }),
  // Shown idle with work, in a mode that goes by itself (just picked, or as the app opens): its next step asked by itself, as
  // its turn's over; its status read again, either way.
  shipIdle: (projectId, worktree) =>
    inOrder(async () => {
      // Its pull requests asked of GitHub again too: one opened meanwhile, by hand.
      prsOf.delete(worktree);
      await goOn(worktree, projectId);
      changed(worktree);
      return loadState();
    }),
} satisfies Partial<Handlers>;
