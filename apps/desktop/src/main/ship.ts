import { atWork } from "../shared/kanban";
import { gated, nextStep, roundsOf, settingValue, SHIP, SHIP_ASKS, STEP_NAMES, STEPS, takerOf, workOf, yours, type ShipMarks, type ShipSeen, type ShipWork, type TakenStep } from "../shared/ship";
import { isSideChat, SKILL_FROM, type Attachment, type SkillId, type Thread } from "../shared/types";
import { replyingThreads, specSent } from "./ai";
import { runningSubagents } from "./backgroundChats";
import { store } from "./data";
import { git } from "./git";
import { forgetPullRequests } from "./github";
import type { Handlers } from "./ipc";
import { userMessage } from "./messages";
import * as repoReviewers from "./repoReviewers";
import { pendingRequests } from "./requests";
import { roundOver, startRound } from "./reviewLoop";
import { taskOf } from "./reviewers";
import { markTask, menuOpened, pickMode, setSetting, shipState } from "./shipStore";
import { skillText } from "./skills";
import { loadState, shownWorktrees, stateChanged } from "./state";
import { defaultBranchOf, projectStatus, workSign, worktreeChanged } from "./status";
import type { StoredProject } from "./store";
import { goOnPastMerge } from "./taskLife";

/**
 * The green button's steps taken by themselves (docs/design.md, Ship button): once a task's turn's over (its agents all
 * done), its next step is taken if it isn't yours (shared/ship.ts takerOf). Review is a round of all its reviewers
 * (reviewLoop.ts), your click on it one too; Push, Create PR and Merge are asked of its Swarm Manager in its chat, in the
 * words your click says. Its pull request merged, the task goes on past it at once (taskLife.ts).
 */

/** What changes a task's marks, one at a time in the order it came, so a step's never asked twice at one commit by two at once. */
let queue: Promise<unknown> = Promise.resolve();
function inOrder<T>(work: () => Promise<T>): Promise<T> {
  const done = queue.then(work, work);
  queue = done.catch(() => {});
  return done;
}

type Task = { project: StoredProject; repo: string; worktree: string; root: Thread; chats: Thread[]; base: string; origin: boolean };

/** The task at a worktree as it is now: its repository, chats and Swarm Manager, its branch and base, whether it has an origin; null if gone or on its base. */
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
  // Never the base branch: nothing's committed or pushed there unasked.
  if (!branch || !base || branch === base) return null;
  return { project, repo, worktree, root: found.root, chats: found.chats, base, origin: origin !== "" };
}

/** Its turn's not over (shared/kanban.ts atWork): the page's button waits for the same. */
const busyIn = (chats: Thread[]): boolean => atWork(chats, { replying: new Set(replyingThreads()), requests: pendingRequests(), subagents: runningSubagents() });

/**
 * The task's work, read from its worktrees' statuses as the page reads it (shared/ship.ts workOf: its own and its agents'
 * branches'), and whether its agents' branches have commits it hasn't (merged in as it's pushed or made a pull request of).
 */
async function workAt({ project, repo, worktree, chats }: Task): Promise<ShipWork & { agents: boolean }> {
  const paths = [worktree, ...new Set(chats.flatMap((c) => (c.worktreePath && c.worktreePath !== worktree ? [c.worktreePath] : [])))];
  const listed = (await shownWorktrees(project)).filter((w) => paths.includes(w.path));
  const [statuses, bots] = await Promise.all([projectStatus(repo, listed), repoReviewers.localOf(project.id)]);
  // Someone a round asks: its project's reviewers, its reviewer agents (those of its pull request once it's open).
  const open = statuses[worktree]?.merge === "pr-open";
  const reviewers = bots.length > 0 || chats.some((c) => c.role === "reviewer" && !c.cloudBot && (c.reviewWhen !== "pr" || open));
  return { ...workOf(statuses, worktree, paths, reviewers), agents: paths.slice(1).some((p) => statuses[p]?.merge === "unmerged") };
}

/** What a step asked by itself says, and the skill it follows: your click's words (ShipButton's act). */
function askOf(step: Exclude<TakenStep, "review">, work: ShipWork & { agents: boolean }, base: string): { text: string; skill: SkillId } {
  if (step === "push") return { text: SHIP_ASKS.push(work.agents), skill: "push" };
  if (step === "pr") return { text: SHIP_ASKS.open(work.agents, base), skill: "create-pr" };
  return { text: SHIP_ASKS.merge(work.open?.number ?? 0), skill: "merge-pr" };
}

/** Says `text` in the chat as the user, its skill attached as a file (as its button attaches it), and has it replied to. */
async function ask(threadId: string, text: string, skill: SkillId): Promise<void> {
  const file: Attachment = { type: "file", mediaType: "text/markdown", filename: `${skill}.md`, url: `data:text/markdown;base64,${Buffer.from(await skillText(skill)).toString("base64")}`, from: SKILL_FROM };
  const sent = await store.update(threadId, (thread) => {
    const message = userMessage(text, [file], Date.now(), thread.messages);
    thread.messages.push(message);
    thread.updatedAt = message.createdAt;
    return message;
  });
  await specSent(threadId, sent);
}

/** A task's marks changed: the page's told, and reads its task's status again (its button follows it, in a window not shown too). */
function changed(worktree: string): void {
  stateChanged();
  worktreeChanged(worktree);
}

const over = (m: ShipMarks): ShipMarks => (m.asked ? { ...m, asked: { ...m.asked, over: true } } : m);

/**
 * The task's turn over (its agents all done, no round going): its next step taken unless it's yours. Review: a round, now
 * if your click asked it (what fails said), else by itself (as its mode's Fix failures says). Another step: asked of its
 * Swarm Manager, once at a commit. Its pull request merged, the task goes on past it now, on a new branch off its base as
 * origin has it (0 changes, the repository as it is), the repository's pull requests read again first.
 */
async function goOn(worktree: string, projectId: string): Promise<void> {
  const { mode, settings, marks } = await shipState();
  const at = await taskAt(worktree, projectId);
  const mark = marks[worktree];
  if (!at || busyIn(at.chats) || mark?.review?.state === "going") return;
  const work = await workAt(at);
  if (work.merged) {
    await goOnPastMerge(at.root.id);
    return changed(worktree);
  }
  const move = moveOf({ mode, settings: settings[mode], marks: mark, work });
  if (move.by === "ask") return take(at, move.step, work);
  if (move.by !== "round") return;
  if (move.clicked) await markTask(worktree, over);
  if (await startRound(worktree, projectId, { settings: move.clicked ? null : settings[mode], pr: work.open !== null })) changed(worktree);
}

/** What a task's turn over leads to: nothing (none next, or yours), a round (your click's, or by itself), or a step asked of its swarm. */
type Move = { by: "none" } | { by: "round"; clicked: boolean } | { by: "ask"; step: Exclude<TakenStep, "review"> };

function moveOf(seen: ShipSeen): Move {
  const step = nextStep(seen.mode, seen.work, seen.marks);
  const clicked = step === "review" && seen.marks?.asked?.step === "review" && !seen.marks.asked.over;
  if (!step || (!clicked && takerOf(seen, step) === "you")) return { by: "none" };
  return step === "review" ? { by: "round", clicked } : { by: "ask", step };
}

/**
 * Push, Create PR or Merge taken by itself: asked of its Swarm Manager, kept as asked at its commit. With no origin to push
 * to, it can't be: kept as asked all the same (over), it's yours (takerOf), and the button pops up for your click.
 */
async function take(at: Task, step: Exclude<TakenStep, "review">, work: ShipWork & { agents: boolean }): Promise<void> {
  const { worktree } = at;
  await markTask(worktree, (m) => ({ ...m, asked: { step, head: work.head ?? "", ...(!at.origin && { over: true as const }) } }));
  if (at.origin) {
    const said = askOf(step, work, at.base);
    await ask(at.root.id, said.text, said.skill);
  }
  changed(worktree);
}

/** The project a task's in, by its Swarm Manager. */
const projectOf = async (worktree: string): Promise<string | null> => (await store.threads()).find((t) => t.worktreePath === worktree && !t.role && !t.reviewRun && !isSideChat(t))?.projectId ?? null;

/** How often rounds going are looked at: one the app quit during, or waiting on its project's reviewers too long. */
const ROUNDS_EVERY = 60_000;

/** From now on (and now): each task's round going looked at every so often, over once its reviewers are all done or it's waited too long. */
export function watchRounds(): void {
  const look = () =>
    shipState()
      .then(async ({ marks }) => {
        for (const [task, mark] of Object.entries(marks)) if (mark.review?.state === "going") await reviewEnded(task);
      })
      .catch((err: unknown) => console.error("couldn't look at review rounds:", err));
  void look();
  setInterval(() => void look(), ROUNDS_EVERY);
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

/**
 * A chat's reply ended. A reviewer agent's: its task's round may be over. Another of the task's, the last at work: its turn's
 * over, so the step it was asked is done (Review's once its round's begun), and its next's taken, as the mode says.
 */
export async function replyEnded(threadId: string): Promise<void> {
  const thread = await store.thread(threadId);
  const found = thread && !thread.reviewRun ? await taskOf(thread) : null;
  if (!thread?.projectId || !found?.root) return;
  const { task } = found;
  if (thread.role === "reviewer") return reviewEnded(task);
  const { projectId } = thread;
  // It may have opened or merged a pull request: the repository's are read again.
  forgetPullRequests();
  await inOrder(async () => {
    const at = await taskAt(task, projectId);
    if (!at || busyIn(at.chats)) return;
    const asked = (await shipState()).marks[task]?.asked;
    if (asked && !asked.over && asked.step !== "review") {
      await markTask(task, over);
      changed(task);
    }
    // A round whose reviewers all ended as its swarm worked: over now.
    if (await roundOver(task, projectId)) changed(task);
    await goOn(task, projectId);
  });
}

/** What the Swarm Manager's told of the button (agent/index.ts): its mode, its steps and who takes each, its settings, its Review. */
export async function shipLines(worktree: string | null): Promise<string[]> {
  if (!worktree) return [];
  const { mode, settings, marks } = await shipState();
  const steps = STEPS[SHIP[mode].kind];
  const names = (list: readonly TakenStep[]) => list.map((s) => STEP_NAMES[s]).join(", then ");
  const itself = steps.filter((s) => !yours(mode, s));
  const set = settings[mode];
  const last = STEP_NAMES[steps.at(-1) ?? "push"];
  return [
    `This task's work is shipped with the green button over the user's input box, in the mode they picked, ${SHIP[mode].name} (${SHIP[mode].description}): after your work, ${names(steps)}.`,
    itself.length > 0 ? `${names(itself)}: taken by the app as soon as your turn's over (your agents all done); the rest the user clicks.` : "The user clicks each step.",
    "Review is the app's: a round of all your reviewers (your reviewer agents, given your work, and the project's reviewers, given your newest commit); what fails comes to you as a message. Commit your work before your turn ends: the project's reviewers review commits.",
    SHIP[mode].auto && set.fix ? `Fix failures is on: fix what a round finds, and commit; once your turn's over it's reviewed again, ${roundsOf(set)} rounds at most.` : "What a round finds, say; don't fix it unless the user asks.",
    ...(gated(mode) ? [set.anyway ? `${last} is asked of you whatever the reviews say (anyway is on).` : `${last} is asked of you only once the reviews pass.`] : []),
    ...reviewLines(marks[worktree], await workSign(worktree)),
    "Push, Create PR and Merge come to you as the user's words (the button's).",
    // In Push's Manual reviews are the user's click: none run unasked, the swarm's own run_reviewers included.
    yours(mode, "review")
      ? "Reviews are the user's to start here (the button's Review): don't run your reviewers yourself (run_reviewers) unless the user asks you to."
      : "You can run your reviewers yourself too (run_reviewers), whenever you want them.",
  ];
}

/** Its Review for its work as it is now: the last round's (passed, or who failed it), or skipped. */
function reviewLines(mark: ShipMarks | undefined, sign: string): string[] {
  const review = mark?.review;
  if (review?.sign !== sign || review.state === "going") return [];
  if (review.state === "skipped") return ["The user skipped Review for your work as it is now."];
  if (review.failed.length === 0) return ["The last round passed your work as it is now."];
  return [`The last round (${review.n}) failed your work as it is now: ${review.failed.join(", ")}. Don't push or merge while it does, unless the user tells you to anyway.`];
}

/** A click's (or the page's look's) change to a task's marks, then its next step taken as its mode says (`goes`); the state after. */
const marked = (worktree: string, change: (m: ShipMarks) => Promise<ShipMarks>, goes = true) =>
  inOrder(async () => {
    const now = await change((await shipState()).marks[worktree] ?? {});
    await markTask(worktree, () => now);
    const projectId = goes ? await projectOf(worktree) : null;
    if (projectId) await goOn(worktree, projectId);
    changed(worktree);
    return loadState();
  });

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
  // Its button clicked: kept as the step last asked, at its commit. Review: its round, now or once its swarm's turn's over;
  // another step, the page asked it of the task's Swarm Manager (as you'd ask it, GitHub connected first for a pull request's).
  shipAsked: (worktree, step) => marked(worktree, async (m) => ({ ...m, asked: { step, head: await git(worktree, "rev-parse", "HEAD").then((out) => out.trim(), () => "") } }), step === "review"),
  // Review skipped (its Skip), for the work as it is: its next step, the one after (taken by itself, as the mode says).
  skipReview: (worktree) => marked(worktree, async (m) => ({ ...m, review: { state: "skipped", sign: await workSign(worktree) } })),
  // Shown idle with work, in a mode that goes by itself (just picked, or as the app opens): its next step taken by itself,
  // its pull requests asked of GitHub again first (one opened by hand meanwhile); its status read again, either way.
  shipIdle: (_projectId, worktree) => {
    forgetPullRequests();
    return marked(worktree, (m) => Promise.resolve(m));
  },
} satisfies Partial<Handlers>;
