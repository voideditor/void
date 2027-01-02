import { chatLink } from "../../shared/chatLinks";
import { byTabOrder } from "../../shared/newChat";
import { CUT, ENDED, isMove } from "../../shared/reports";
import { isAgent, isWithin, lookup, sessionIdOf, subtreeOf } from "../../shared/sessions";
import { savedLog } from "../../shared/messages";
import type { StopBy } from "../../shared/cutOff";
import type { Message, Thread, ThreadHead, ThreadInfo, WorkItem, WorkLog } from "../../shared/types";
import { interrupt, isBusy, liveReply, type ReplyOutcome } from "../ai";
import { forgetBackgroundChat, knowBackgroundChats, runningSubagents } from "../backgroundChats";
import { isBackgroundWorktree } from "../backgroundWorktrees";
import { exec, GIT_MS } from "../children";
import * as data from "../data";
import { previewsOf } from "../previews";
import { goingOnSoon, keptStopping, stopping } from "../replies";
import { pendingRequests } from "../requests";
import type { Store } from "../store";
import { stopCommandsOf, stopTasksOf } from "../tasks";
import { line, reportAll, reportsHeld } from "./reports";
import { triggersOf } from "./triggerInput";

/** Direct messages travel anywhere within a task. Delegated results go only to the worker's parent,
 * batched into one turn, or returned to a waiting caller. A user stop or archive leaves a line without waking it. */

const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd, timeout: GIT_MS, maxBuffer: 16 * 1024 * 1024 })).stdout;

/** Who's stopping a chat's turn, said as it's stopped (its parent: interrupt_agent, archive_agent, a wait given up); none said, you. */
export const stoppedBy = (id: string, by: StopBy): void => void stopping.set(id, by);

/** A background agent its parent's turn waits on (start_background_agent's wait): what hears its report as its turn ends. */
const waiting = new Map<string, (report: string) => void>();

/** Each parent's reports so far, held till none of the turns it began goes on. */
const batches = new Map<string, { of: string; at: number; text: string }[]>();

/** Where a child is (list_agents, its report); `offline`, cut off by a lost connection, to go on by itself once that's back. */
export type AgentState = "working" | "waiting" | "offline" | "stopped" | "failed" | "done";

/** Still asking the user what a quit left it asking (main/keptAsks.ts): its turn goes on once they've answered. */
const leftAsking = (chat: ThreadHead) => !!chat.asking?.length;

export function stateOf(chat: ThreadHead): AgentState {
  if (pendingRequests().some((r) => r.threadId === chat.id) || chat.asking?.some((ask) => !ask.answered)) return "waiting";
  // About to go on by itself after a quit (main/resumeAfterQuit.ts), it's at work already.
  if (isBusy(chat.id) || goingOnSoon.has(chat.id) || (runningSubagents()[chat.id] ?? 0) > 0) return "working";
  if (chat.stopped) return "stopped";
  if (chat.failed) return chat.failed.offline ? "offline" : "failed";
  return "done";
}

/**
 * Its turn isn't over: it's at it, goes on once the connection's back (backOnline.ts), or once the user's answered what a quit
 * left it asking, still owing its parent its report.
 */
const goesOn = (chat: ThreadHead) => ["working", "offline"].includes(stateOf(chat)) || leftAsking(chat);

/** Whether a turn `parent` began still goes on (a background agent's, or an agent's under it, at any depth its own to wait on), but one its own turn waits on, or one it only hears the end of (Thread.owed's `moved`). */
const awaits = async (store: Store, parent: string): Promise<boolean> => (await store.threads()).some((t) => t.parentId === parent && t.owed === true && !t.archivedAt && !waiting.has(t.id));

/** Whether a turn of the chat's is yet to end: it's replying (waiting on the user too), it goes on by itself, or it waits on the agents it set working. */
export const midTurn = async (store: Store, chat: ThreadHead): Promise<boolean> => isBusy(chat.id) || goesOn(chat) || (await awaits(store, chat.id));

/** A stopped child's status line doesn't start a new turn, nor does a move's (sessionMoves.ts), this chat's own or another's. Don't look past any other input. */
function statusLine(m: Message): boolean {
  if (m.role !== "user" || !m.app || m.fromAgent || !m.text.startsWith("[agent report] ")) return false;
  const [heading = ""] = m.text.slice("[agent report] ".length).split("\n", 1);
  return isMove(heading) || Object.values(CUT).some((ending) => heading.endsWith(` ${ending}`));
}

/** Saved message text also contains progress before tool calls. Only the final answer goes to the parent, and in its popup (notify.ts). */
export function finalAnswer(last: Message | undefined, state: AgentState): string {
  if (state !== "done" || last?.role !== "assistant") return "";
  const answer: string[] = [];
  for (const part of last.parts ?? []) {
    if ("toolCallId" in part) answer.length = 0;
    if (part.type === "text") answer.push(part.text);
  }
  return last.parts?.length ? answer.join("\n\n").trim() : last.text;
}

/**
 * A chat's children, in their tabs' order (oldest first; one moved in, as it joined: byTabOrder): those it started or took in
 * (`parentId`), its agents and its background agents.
 */
function childrenIn(threads: readonly ThreadInfo[]) {
  const children = threads.filter((t) => !t.archivedAt && t.parentId !== undefined && (isAgent(t) || t.role === "background")).sort(byTabOrder);
  return (chat: ThreadHead) => children.filter((t) => t.projectId === chat.projectId && t.parentId === chat.id);
}

export async function childrenOf(store: Store, chat: ThreadHead): Promise<ThreadInfo[]> {
  return childrenIn(await store.threads())(chat);
}

/**
 * One of a task's: by `tab` its session's own chat alone (Main); every other by its name, its chat's title, as its tab has it
 * (the user's call, Dec 22: tabs "all get the name of their session"), never by its place, which the user reorders.
 */
type Member = { chat: ThreadHead; tab?: string | undefined; relation: string; parentId?: string | undefined };

/** Resolve within the supplied scope only. An exact id, or Main, wins over a title. */
export function namedAgent(members: Member[], name: string): Member {
  const exact = members.find((m) => m.chat.id === name) ?? members.find((m) => m.tab === name);
  if (exact) return exact;
  const found = members.filter(({ chat }) => chat.title === name || (isAgent(chat) && chat.worktreeLabel === name));
  if (found.length > 1) throw new Error(`More than one agent is called ${name}: use its id from list_agents.`);
  const [member] = found;
  if (!member) throw new Error("No available agent with that name or id here. Check list_agents.");
  return member;
}

/** One a chat can stop or close by name: any agent or background agent under it, at any depth, though messages can cross the tree. */
export async function findUnder(store: Store, me: ThreadHead, name: string): Promise<ThreadHead> {
  const threads: ThreadHead[] = await store.threads();
  const byId = lookup(threads);
  const under = threads.filter((t) => !t.archivedAt && t.id !== me.id && t.projectId === me.projectId && (isAgent(t) || t.role === "background") && isWithin(t, me.id, byId));
  return namedAgent(under.map((chat) => ({ chat, relation: "under you" })), name).chat;
}

/**
 * The same addresses from every chat in the session: its own chat (Main), the agents under it at any depth (shared/sessions.ts),
 * and under each, its background agents. A side chat's family is its own: it and its background agents.
 */
export async function familyOf(store: Store, me: ThreadHead): Promise<Member[]> {
  const threads = await store.threads();
  const byId = lookup<ThreadHead>(threads);
  const root = familyRoot(me, byId);
  if (!root || root.archivedAt || root.projectId !== me.projectId) throw new Error("Agent task unavailable.");
  const family: Member[] = [{ chat: root, tab: "Main", relation: relationOf(root, me, byId) }];
  const open = threads.filter((t) => !t.archivedAt && t.projectId === root.projectId);
  const seen = new Set([root.id]);
  for (const { chat: parent } of family) {
    if (parent.role === "background") continue;
    const helpers = open.filter((t) => t.role === "background" && t.parentId === parent.id);
    for (const chat of parent === root && root.role !== "side" ? [...subtreeOf(open, root.id), ...helpers] : helpers) {
      if (seen.has(chat.id)) continue;
      seen.add(chat.id);
      // Who its turns are owed to, messaged: who started it.
      family.push({ chat, relation: relationOf(chat, me, byId), parentId: chat.parentId });
    }
  }
  return family;
}

function relationOf(chat: ThreadHead, me: ThreadHead, byId: (id: string) => ThreadHead | undefined) {
  if (chat.id === me.id) return "you";
  if (chat.id === me.parentId) return "your parent";
  if (chat.parentId === me.id) return "your child";
  if (me.parentId !== undefined && chat.parentId === me.parentId) return "your sibling";
  return me.parentId !== undefined && chat.id === byId(me.parentId)?.parentId ? "your parent's parent" : "in your family";
}

/**
 * A chat's own worktree, if it has one (an agent's branch; a background agent's own, not its parent's): its branch, the commits
 * on it its parent's branch hasn't, and its uncommitted files.
 */
async function ownBranch(store: Store, chat: ThreadHead, parent: ThreadHead | null) {
  const worktree = chat.worktreePath;
  const base = isAgent(chat) ? ((await store.layout()).branches[worktree ?? ""] ?? parent?.worktreePath) : parent?.worktreePath;
  if (!worktree || !base || worktree === base || (chat.role === "background" && !isBackgroundWorktree(worktree))) return {};
  const branch = chat.worktreeLabel;
  const [ahead, status] = await Promise.all([git(base, "rev-list", "--count", `HEAD..${branch}`).catch(() => "0"), git(worktree, "status", "--porcelain").catch(() => "")]);
  return { branch, worktree, commitsAhead: Number(ahead.trim()) || 0, uncommitted: status.split("\n").filter(Boolean).length };
}

/**
 * A child as list_agents has it (and its report): its ID, names, kind, how it's related (family) and how it stands, its
 * background agents at work, its final answer, its chat's link (an agent's) and previews, and its own
 * worktree's branch, commits and uncommitted files, if it has one.
 */
export async function describe(store: Store, chat: ThreadHead | Thread, more: { relation?: string | undefined; tab?: string | undefined } = {}) {
  const parent = chat.parentId ? await store.info(chat.parentId) : null;
  // Its turn over but for the agents it started: at work still, what it said so far no answer.
  const waits = !!chat.owed && (await awaits(store, chat.id));
  // Its final answer: read from its file, for one listed without its messages.
  const messages = "messages" in chat ? chat.messages : ((await store.whole(chat.id, { keep: false }))?.messages ?? []);
  return {
    id: chat.id,
    agent: chat.title,
    ...(more.tab && { tab: more.tab }),
    kind: chat.role === "background" ? "background agent" : "agent",
    ...(more.relation && { relation: more.relation, startedBy: parent?.title ?? null }),
    ...standing(chat, messages, waits),
    ...triggersOf(chat),
    link: chat.role === "background" ? null : chatLink(chat.title, chat.id),
    previews: await previewsOf([chat.id]),
    ...(await ownBranch(store, chat, parent)),
  };
}

/** How a child stands: its state (who stopped it, if it's stopped; `waits`, on agents of its own), its background agents at work, its final answer (and whether it ran out of steps). */
function standing(chat: ThreadHead, messages: Message[], waits: boolean) {
  const own = stateOf(chat);
  const state = own === "done" && waits ? "working" : own;
  let i = messages.length - 1;
  let last = messages[i];
  while (last && statusLine(last)) last = messages[--i];
  return {
    state,
    ...(state === "stopped" && chat.stopped && { stoppedBy: chat.stopped.by }),
    backgroundAgentsWorking: runningSubagents()[chat.id] ?? 0,
    finalMessage: finalAnswer(last, state),
    ...(last?.ranOut && { ranOutOfSteps: true }),
  };
}
type Described = Awaited<ReturnType<typeof describe>>;

/** What it's called in its parent's chat: a background agent's says so ("Background agent Read the docs"). */
const nameOf = (chat: ThreadHead) => (chat.role === "background" ? `Background agent ${chat.title}` : chat.title);
const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
/** How a turn of its that ended by itself ended, in its report's first line. */
const ENDS: Partial<Record<AgentState, string>> = { failed: ENDED.failed, waiting: ENDED.waiting };

/** Who a report or line's of: an agent's chat's link (its tab opens from it), a background agent's ID. */
const whose = (chat: ThreadHead, d: { link: string | null }) => (d.link ? `- Chat: ${d.link}` : `- Id: ${chat.id}`);

/** Keep routing and integration details beside the final answer, outside its Markdown. */
function reportOf(chat: ThreadHead, d: Described): string {
  return [
    `[agent report] ${nameOf(chat)} ${ENDS[d.state] ?? ENDED.done}`,
    "",
    whose(chat, d),
    ...(d.previews.length > 0 ? [`- Previews: ${d.previews.map((p) => p.link).join(", ")}`] : []),
    ...(d.branch !== undefined ? [`- Branch: ${d.branch} (${counted(d.commitsAhead, "commit")} your branch doesn't have, ${counted(d.uncommitted, "uncommitted file")})`] : []),
    ...(d.finalMessage ? ["", d.finalMessage] : []),
    ...(d.ranOutOfSteps ? ["", "[It ran out of steps before it finished.]"] : []),
  ].join("\n");
}

/**
 * Whose family a chat's in (familyOf): up a background agent's parents, to the chat it helps; that one's session's own chat
 * (its link: shared/sessions.ts), or a side chat itself. Null if a parent's gone.
 */
function familyRoot(chat: ThreadHead, byId: (id: string) => ThreadHead | undefined): ThreadHead | null {
  const seen = new Set([chat.id]);
  let at = chat;
  while (at.role === "background" && at.parentId) {
    const parent = byId(at.parentId);
    if (!parent || seen.has(parent.id)) return null;
    seen.add(parent.id);
    at = parent;
  }
  return at.role === "side" ? at : (byId(sessionIdOf(at, byId)) ?? at);
}

/** Its family's own chat (familyRoot): its session's, but a side chat's (or its background agents'), the side chat. */
export async function rootOf(store: Store, chat: ThreadHead): Promise<ThreadHead> {
  const root = familyRoot(chat, lookup<ThreadHead>(await store.threads()));
  if (!root) throw new Error("This agent’s parent is no longer available.");
  return root;
}

/** A line for its parent, which wakes nothing: it was stopped by you, archived, deleted, or cut off as the app quit. */
const lineOf = (chat: ThreadHead, how: string) => [`[agent report] ${nameOf(chat)} ${how}`, "", whose(chat, { link: chat.role === "background" ? null : chatLink(chat.title, chat.id) })].join("\n");

/**
 * The parent's reports held so far, all at once, once it's not busy (its own turn's end sends them: agentTurnEnded; it may
 * start more meanwhile) and none of the turns it began goes on (but one its own turn waits on).
 */
async function sendBatch(store: Store, parent: string): Promise<void> {
  if (isBusy(parent) || (await awaits(store, parent))) return;
  const batch = batches.get(parent) ?? [];
  batches.delete(parent);
  if (batch.length > 0) await reportAll(parent, batch);
}

const clearOwed = (store: Store, id: string) =>
  store.update(id, (t) => {
    delete t.owed;
  });

/**
 * One fewer to wait on, a turn `parent` began over or no longer its (moved away, stopped, archived, deleted): the reports held
 * for it sent (sendBatch), or, none held and its own turn over but for that one, its report to the one over it.
 */
export async function settleParent(store: Store, parent: string): Promise<void> {
  await sendBatch(store, parent);
  const chat = await store.thread(parent);
  if (chat?.owed && !isBusy(parent) && !goesOn(chat)) await settleOwed(store, parent, null, Date.now());
}

/**
 * A turn of a child's it owes its parent (begun by that one, or going as it came under it) ended (`at`; `by`, who stopped it, if it was stopped): its report (held with the
 * others', or its wait's result), its line, or nothing yet if it goes on, or an agent it started does (its answer's the one it
 * gives once that's reported); then its parent, if its own turn waited only on it.
 */
async function settleOwed(store: Store, id: string, by: StopBy | null, at: number): Promise<void> {
  const chat = await store.thread(id);
  if (!chat?.owed || !chat.parentId) return;
  if (!by && (goesOn(chat) || (await awaits(store, id)))) return;
  // Recheck inside the write queue. A parent can send another instruction after the read above.
  if (!(await claimReport(store, chat, by))) return;
  const heard = waiting.get(id);
  waiting.delete(id);
  if (by) await stoppedTurn(chat, chat.parentId, { by, at, heard });
  else await sendResult(store, chat, chat.parentId, { at, heard });
  await settleParent(store, chat.parentId);
}

/** A wait gets exactly one tool result. Other completions arrive together. */
async function sendResult(store: Store, chat: Thread, parent: string, { at, heard }: { at: number; heard: ((report: string) => void) | undefined }): Promise<void> {
  const text = reportOf(chat, await describe(store, chat));
  if (heard) return heard(text);
  const others = (batches.get(parent) ?? []).filter((r) => r.of !== chat.id);
  batches.set(parent, [...others, { of: chat.id, at, text }]);
}

function claimReport(store: Store, chat: Thread, by: StopBy | null) {
  const last = chat.messages.at(-1)?.id;
  return store.update(chat.id, (now) => {
    if (!now.owed || now.archivedAt || now.parentId !== chat.parentId) return false;
    if (isBusy(now.id) || now.messages.at(-1)?.id !== last || now.steers?.some((s) => s.app && !s.quiet)) return false;
    if (!by && goesOn(now)) return false;
    delete now.owed;
    return true;
  });
}

/** A child's turn its parent began, stopped: its wait told so; else, stopped by you, a line for its parent (its parent's own stop, nothing). */
async function stoppedTurn(chat: ThreadHead, parent: string, o: { by: StopBy; at: number; heard: ((report: string) => void) | undefined }): Promise<void> {
  if (o.heard) o.heard(`${nameOf(chat)} was stopped${o.by === "you" ? " by the user" : ""}.`);
  else if (o.by === "you") await line(parent, chat.id, o.at, lineOf(chat, CUT.user));
}

/**
 * A chat's reply ended (main.ts): the reports held for it as it replied (agent/reports.ts), and its children's, if none goes on;
 * then, a background agent's, its commands stop with its turn; a turn its parent began,
 * its report or line. One the connection cut off isn't over: it goes on by itself (backOnline.ts).
 */
export async function agentTurnEnded(threadId: string, outcome: ReplyOutcome): Promise<void> {
  const at = Date.now();
  const by = stopping.get(threadId) ?? "you";
  stopping.delete(threadId);
  await reportsHeld(threadId, outcome);
  const store = data.store;
  const chat = await store.thread(threadId);
  if (!chat) return;
  // Its children's reports, held while it was busy, if none of them goes on (stopped, they wake nothing).
  await sendBatch(store, threadId);
  if (outcome === "offline") return;
  if (chat.role === "background" && !isBusy(threadId)) stopCommandsOf(threadId);
  if (chat.owed) await settleOwed(store, threadId, outcome === "stopped" ? by : null, at);
}

/** interrupt_agent's, on a child whose turn hadn't started yet (asked for, not going): nothing ends, so it's no longer owed, and its parent's other reports go. */
export async function stoppedEarly(store: Store, id: string): Promise<void> {
  const chat = await store.thread(id);
  if (!chat?.owed || isBusy(id) || !chat.parentId) return;
  stopping.delete(id);
  await clearOwed(store, id);
  await settleParent(store, chat.parentId);
}

/** Its parent's turn waits on it (start_background_agent's wait): its report, once its turn ends; that turn stopped, it's stopped too. */
export function waitFor(id: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    waiting.set(id, resolve);
    signal.addEventListener(
      "abort",
      () => {
        if (waiting.get(id) !== resolve) return;
        waiting.delete(id);
        stoppedBy(id, "parent");
        void interrupt(id);
        reject(new Error("Stopped."));
      },
      { once: true },
    );
  });
}

/**
 * archive_agent, on one under it: a child and all under it (its children, theirs, and their side chats) stopped by its parent (so no report, no
 * line) and archived; its parent's other reports go, if they waited only on it.
 */
export async function killTree(store: Store, child: ThreadHead): Promise<ThreadHead[]> {
  const tree: ThreadHead[] = [];
  const gather = async (chat: ThreadHead): Promise<void> => {
    tree.push(chat);
    for (const c of await childrenOf(store, chat)) await gather(c);
  };
  await gather(child);
  const ids = new Set(tree.map((t) => t.id));
  const sides = (await store.threads()).filter((t) => t.sideOf !== undefined && ids.has(t.sideOf) && !t.archivedAt);
  const now = Date.now();
  for (const chat of [...tree, ...sides]) {
    stoppedBy(chat.id, "parent");
    waiting.delete(chat.id);
    forgetBackgroundChat(chat.id);
    await store.update(chat.id, (t) => {
      delete t.owed;
      t.archivedAt ??= now;
    });
  }
  await Promise.all([...tree, ...sides].map((chat) => interrupt(chat.id)));
  for (const chat of [...tree, ...sides]) stopTasksOf(chat.id);
  if (child.parentId) await settleParent(store, child.parentId);
  return tree;
}

/** You archived or deleted a chat (threads.ts): a background agent's isn't one any more; a child its parent waits on leaves it a line. */
export async function cutOff(chat: ThreadHead, how: "archived" | "deleted"): Promise<void> {
  forgetBackgroundChat(chat.id);
  const heard = waiting.get(chat.id);
  waiting.delete(chat.id);
  heard?.(`${nameOf(chat)} ${CUT[how]}.`);
  if (!chat.owed || !chat.parentId) return;
  // Before its parent's settled: one still on disk as it's deleted would be waited on.
  await clearOwed(data.store, chat.id);
  await line(chat.parentId, chat.id, Date.now(), lineOf(chat, CUT[how]));
  await settleParent(data.store, chat.parentId);
}

/**
 * The app started (main.ts): its background agents' chats known; a turn a parent began that a quit cut off, stopped so, and
 * a line for its parent. One that goes on by itself (`resuming`, resumeAfterQuit.ts; or waiting for the connection,
 * backOnline.ts), or once the user's answered what the quit left it asking (keptAsks.ts), still owes its parent its turn's
 * report; so does one idle that waits on it, at any depth, not cut off at all.
 */
export async function afterRestart(store: Store, resuming: ReadonlySet<string> = new Set()): Promise<void> {
  const threads = await store.threads();
  knowBackgroundChats(threads);
  const at = Date.now();
  const byId = lookup<ThreadHead>(threads);
  const owing = threads.filter((t) => t.owed && !t.archivedAt);
  const waiters = new Set<string>();
  for (const going of owing.filter((t) => resuming.has(t.id) || t.failed?.offline || leftAsking(t))) {
    for (let up: ThreadHead | undefined = going; up?.owed === true && up.parentId && !waiters.has(up.parentId); up = byId(up.parentId)) waiters.add(up.parentId);
  }
  for (const chat of owing.filter((t) => !t.failed?.offline && !leftAsking(t))) {
    if (resuming.has(chat.id)) await store.update(chat.id, (t) => void (t.stopped = { at, by: "quit" }));
    else if (!waiters.has(chat.id)) await cutOffByQuit(store, chat, at);
  }
}

async function cutOffByQuit(store: Store, chat: ThreadHead, at: number): Promise<void> {
  await store.update(chat.id, (t) => {
    delete t.owed;
    t.stopped = { at, by: "quit" };
  });
  if (chat.parentId) await line(chat.parentId, chat.id, at, lineOf(chat, CUT.quit));
}

/** One that was to go on by itself and doesn't (resumeAfterQuit.ts): cut off after all, its parent's other reports sent. */
export async function notResumed(store: Store, id: string): Promise<void> {
  const chat = await store.info(id);
  if (!chat?.owed || chat.archivedAt) return;
  await cutOffByQuit(store, chat, Date.now());
  if (chat.parentId) await settleParent(store, chat.parentId);
}

/** A background agent's card in its parent's Background tab: at work while it's busy (asking the user too, about to go on after a quit); then done, stopped or failed. */
function itemOf(chat: ThreadHead, lastAt: number | null): WorkItem {
  const busy = isBusy(chat.id) || goingOnSoon.has(chat.id) || leftAsking(chat);
  const end = endOf(chat);
  const ended = busy ? null : (lastAt ?? chat.updatedAt);
  let exitCode: number | null = null;
  if (!busy) exitCode = end.failed || end.stopped ? 1 : 0;
  return { id: chat.id, kind: "agent", title: chat.title, toolCallId: chat.startCall ?? chat.id, background: !chat.waited, startedAt: chat.createdAt, endedAt: ended, exitCode, stopped: !busy && end.stopped, interrupted: !busy && end.interrupted };
}

/**
 * How a background agent's turn ended, for its card: stopped (being stopped with no reply going too, till its Stop's saved:
 * keptStopping, never Interrupted by the quit meanwhile), cut off (the quit, the connection), failed.
 */
function endOf(chat: ThreadHead): { stopped: boolean; interrupted: boolean; failed: boolean } {
  const halting = keptStopping.has(chat.id);
  return { stopped: !!chat.stopped || halting, interrupted: !halting && (chat.stopped?.by === "quit" || !!chat.failed?.offline), failed: !!chat.failed };
}

/** Each chat's background agents, as its Background tab lists them (AppState.work, beside its commands). */
export async function backgroundWork(store: Store): Promise<Record<string, WorkItem[]>> {
  const work: Record<string, WorkItem[]> = {};
  for (const chat of await store.threads()) if (chat.role === "background" && chat.parentId && !chat.archivedAt) (work[chat.parentId] ??= []).push(itemOf(chat, chat.lastAt));
  return work;
}

/** A background agent's page (WorkView): its card, and its chat as it is, the reply it's writing too. */
export async function backgroundLog(store: Store, parent: string, id: string): Promise<WorkLog | null> {
  const chat = await store.thread(id);
  if (chat?.role !== "background" || chat.parentId !== parent) return null;
  const messages = savedLog(chat.messages);
  const going = liveReply(id);
  return { item: itemOf(chat, chat.messages.at(-1)?.createdAt ?? null), output: "", log: null, chat: going ? [...messages, going] : messages };
}

/** Your Stop on a background agent's card: its turn stopped (by you), once it's ended; false if it's no background agent of `parent`'s. */
export async function stopBackground(store: Store, parent: string, id: string): Promise<boolean> {
  const chat = await store.thread(id);
  if (chat?.role !== "background" || chat.parentId !== parent) return false;
  await interrupt(id);
  return true;
}
