import { randomUUID } from "node:crypto";
import { compactionShown } from "../shared/compacting";
import { nextRun } from "../shared/schedule";
import { NEXT_RUN, ruleFrom, type NewTrigger, type Trigger } from "../shared/triggers";
import { isAside, isHiddenChat, type Message, type Thread, type ThreadInfo } from "../shared/types";
import { newestOf, repoDefaultBranch } from "./branches";
import { store } from "./data";
import { slowGit } from "./git";
import { going, repliesHeld } from "./replies";
import { liveProject, stateChanged, steered } from "./state";
import { worktreeChanged } from "./status";

/**
 * What sends sessions messages (docs/design.md, Triggers): their schedules, kept with each chat (Thread.triggers), any of your sessions
 * or an agent under one alike (the user's call, Dec 26: "it should be allowed both on sessions and subsessions (nothing special about a
 * root item)"), and run here while the app's open. A schedule due while it was closed runs once, within a minute of it opening. Only
 * PR bots run on pull requests (Mathew's call, Dec 31): a session's pull request trigger of before then is kept as it was, never run,
 * and no new one's taken.
 */

/** Whether a chat can have triggers: a session's own or an agent, not a side chat, a background agent or a review's. */
export const takesTriggers = (chat: Pick<Thread, "role" | "reviewRun">): boolean => !isAside(chat) && !isHiddenChat(chat);

const MOST = 20;
const wordsOf = (text: string | undefined) => text?.trim().slice(0, 8000) ?? "";

/** A trigger as it's saved: one new or changed from `was`, next due (or counted) from now. */
export function keptTrigger(id: string, asked: NewTrigger, was: Trigger | undefined, now: number): Trigger {
  const text = wordsOf(asked.text);
  const own = { id, ...(text && { text }) };
  if (asked.kind === "pull_request") return { ...own, kind: asked.kind, rule: ruleFrom(asked.rule), since: was?.kind === "pull_request" ? was.since : now };
  const { from: _, ...schedule } = asked.schedule;
  const { from, ...before } = was?.kind === "schedule" ? was.schedule : { from: now };
  if (was?.kind === "schedule" && JSON.stringify(before) === JSON.stringify(schedule)) return { ...own, kind: "schedule", schedule: was.schedule, nextAt: was.nextAt };
  const set = { ...schedule, from: now };
  return { ...own, kind: "schedule", schedule: set, nextAt: nextRun(set, now) };
}

/** A chat's triggers, all of them, as they now are. */
export async function setTriggers(threadId: string, asked: (NewTrigger & { id: string })[]): Promise<void> {
  if (asked.length > MOST) throw new Error(`A session can have ${MOST} triggers.`);
  const now = Date.now();
  await store.update(threadId, (t) => {
    if (!takesTriggers(t)) throw new Error("Only a session can have triggers.");
    const was = t.triggers ?? [];
    if (asked.some((a) => a.kind === "pull_request" && !was.some((w) => w.id === a.id))) throw new Error("Only PR bots run on pull requests: a session's runs on a schedule.");
    const next = asked.map((a) => keptTrigger(a.id, a, was.find((w) => w.id === a.id), now));
    if (next.length > 0) t.triggers = next;
    else delete t.triggers;
  });
}

/** One more, its ID given back. */
export async function addTrigger(threadId: string, asked: NewTrigger): Promise<Trigger> {
  const { triggers = [] } = await store.need(threadId);
  const id = randomUUID();
  await setTriggers(threadId, [...triggers, { ...asked, id }]);
  const made = (await store.need(threadId)).triggers?.find((t) => t.id === id);
  if (!made) throw new Error("Couldn’t add the trigger.");
  return made;
}

const RUN_AT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Starts a chat that never has (threads.ts start, which loads this). */
let startWaiting: (threadId: string) => Promise<unknown> = async () => {};

/**
 * A trigger's message in its chat, `title` over it (when it ran, or its pull request): one that's never started starts, with its
 * own first message; else it goes in as soon as what the chat's on is done. One it hasn't got to yet is enough: waiting on you
 * all night, an hourly one isn't told nine times over.
 */
async function fire(threadId: string, title: string, textFor: (chat: Thread) => string): Promise<void> {
  const chat = await store.need(threadId);
  if (chat.unassigned) {
    await startWaiting(threadId);
    return;
  }
  const text = textFor(chat);
  if (chat.steers?.some((s) => s.app && s.title && s.text === text)) return;
  await steered(threadId, text, [], { app: true, title, queue: "later" });
}

/**
 * What a schedule says: its own words; else that it's time. A session goes on for months, though, and a compacted chat (Void's
 * own, or its agent's: shared/compacting.ts) has only a summary left of what came before: compacted since its first message
 * was last said, or reset past it, the run says that again, whole.
 */
export function runText({ messages, title }: Pick<Thread, "messages" | "title">, own: string | undefined): string {
  if (own) return own;
  const first = messages.find((m) => m.role === "user")?.text || title;
  const last = (is: (m: Message) => boolean) => messages.map(is).lastIndexOf(true);
  const said = last((m) => m.role === "user" && m.text === first);
  const compacted = last((m) => !!m.parts?.some((p) => p.type === "data-compaction" && compactionShown("data" in p ? p.data : null) === "compacted"));
  return said > compacted ? NEXT_RUN : first;
}

/**
 * A chat's worktree brought up to its project's default branch, while it has nothing of its own there: one session goes on for
 * months, and what it looks at is the code as it is now. With commits of its own, or changes in the way, it's left as it is.
 */
async function catchUp({ projectId, worktreePath }: Pick<Thread, "projectId" | "worktreePath">): Promise<void> {
  const project = await liveProject(projectId);
  if (!project?.path || !worktreePath || worktreePath === project.path) return;
  const base = await repoDefaultBranch(project.path);
  if (!base) return;
  await slowGit(worktreePath, "merge", "--ff-only", "--quiet", await newestOf(project.path, base));
  worktreeChanged(worktreePath);
}

/** A schedule's run, due now or asked for (runTrigger). */
async function runSchedule(threadId: string, trigger: Trigger): Promise<void> {
  const chat = await store.need(threadId);
  if (!chat.unassigned && !going(threadId)) await catchUp(chat).catch((err: unknown) => console.error("A session's worktree couldn't be brought up to date:", err));
  await fire(threadId, RUN_AT.format(Date.now()), (now) => runText(now, trigger.text));
}

/** As if this one were due: the checks', as no button runs one (the user's call, Dec 27: "never show Run now"). Of pull requests, there's none to say which, so only a schedule's. */
export async function runTrigger(threadId: string, triggerId: string): Promise<void> {
  const trigger = (await store.need(threadId)).triggers?.find((t) => t.id === triggerId);
  if (trigger?.kind !== "schedule") throw new Error("That trigger was removed.");
  await runSchedule(threadId, trigger);
  stateChanged();
}

/** The chats whose triggers run here: open ones, yours, with some. */
export const triggered = async (): Promise<ThreadInfo[]> => (await store.threads()).filter((t) => !!t.triggers?.length && !t.archivedAt && takesTriggers(t));

/** Schedules due now, each next as it has it; then each chat's run, one at a time, not under the store's lock (a run takes it). */
async function runDue(): Promise<void> {
  // Signed out (stopSessions.ts): one due meanwhile runs once someone's in again, as one due while the app was closed does.
  if (repliesHeld()) return;
  const now = Date.now();
  const isDue = (t: Trigger) => t.kind === "schedule" && t.nextAt <= now;
  for (const chat of await triggered()) {
    const due = chat.triggers?.filter(isDue) ?? [];
    if (due.length === 0) continue;
    await store.update(chat.id, (t) => void (t.triggers = (t.triggers ?? []).map((one) => (one.kind === "schedule" && isDue(one) ? { ...one, nextAt: nextRun(one.schedule, now) } : one))));
    // Several due at once that say the same are one run.
    const runs = due.filter((t, i) => due.findIndex((other) => other.text === t.text) === i);
    for (const trigger of runs) await runSchedule(chat.id, trigger).catch((err: unknown) => console.error(`“${chat.title}” didn’t run:`, err));
    stateChanged();
  }
}

/** How often schedules are looked at; sooner in the checks. */
const EVERY = (process.argv.includes("--mock-ai") && Number(process.env.VOID_TRIGGERS_EVERY_MS)) || 60_000;

/** From now on, sessions are sent what their schedules say as they're due; one that never started is started by `start`. */
export function startTriggers(start: typeof startWaiting): void {
  startWaiting = start;
  let looking = false;
  setInterval(() => {
    if (looking) return;
    looking = true;
    void runDue()
      .catch((err: unknown) => console.error("Couldn't look at the sessions' schedules:", err))
      .finally(() => (looking = false));
  }, EVERY);
}
