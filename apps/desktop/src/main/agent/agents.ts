import { chatLink } from "../../shared/chatLinks";
import { CUT, ENDED, SAYS } from "../../shared/reports";
import { fieldsOf } from "../../shared/specState";
import type { StopBy, Thread, WorkItem, WorkLog } from "../../shared/types";
import { interrupt, isBusy, liveReply, replyFailed, type ReplyOutcome } from "../ai";
import { forgetBackgroundChat, knowBackgroundChats, runningSubagents } from "../backgroundChats";
import { isBackgroundWorktree } from "../backgroundWorktrees";
import { exec } from "../children";
import * as data from "../data";
import { previewsOf } from "../previews";
import { pendingRequests } from "../requests";
import type { Store } from "../store";
import { clip, stopCommandsOf, stopTasksOf } from "../tasks";
import { line, reportAll, reportBlocker, reportsHeld } from "./reports";

/**
 * Agents (docs/design.md, Agents): each a chat its parent started: an agent (a tab on a branch of its own, the Swarm
 * Manager's: start_agent) or a background agent (no tab, any chat's helper: start_background_agent). Each turn of a child's
 * its parent began (its start, message_agent: `owed`) ends with its report in its parent's chat, "[agent report] Add the page
 * finished", its final message (a branch agent's recap first): held till none of the turns the parent began goes on, then all at
 * once, one turn for them all; a background agent its parent's turn waits on (wait), that call's result instead. One stopped
 * by you, archived, deleted or cut off as the app quit leaves its parent a line, which wakes nothing; one its parent stopped or
 * killed, nothing. A stopped one stays so till a message (yours, or its parent's) starts it again.
 */

const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 })).stdout;

/** Who's stopping a chat's turn, said as it's stopped (its parent: stop_agent, kill_agent, a wait given up); none said, you. */
const stopping = new Map<string, StopBy>();
export const stoppedBy = (id: string, by: StopBy): void => void stopping.set(id, by);

/** A background agent its parent's turn waits on (start_background_agent's wait): what hears its report as its turn ends. */
const waiting = new Map<string, (report: string) => void>();

/** Each parent's reports so far, held till none of the turns it began goes on. */
const batches = new Map<string, { of: string; at: number; text: string }[]>();
/** Children done with a turn their parent began, their reports held for it (batches) till they're in its chat. */
const unreported = new Set<string>();

/**
 * The chats owing their parent a report (AppState.owing): on a turn it began (`owed`), or done with it, their report not in its
 * chat yet. At work, as their parent sees them: what it handed them (a spec's items) shows in progress till then.
 */
export const owing = (threads: readonly Thread[]): string[] => threads.filter((t) => !t.archivedAt && (t.owed === true || unreported.has(t.id))).map((t) => t.id);

/** Where a child is (list_agents, its report). */
export type AgentState = "working" | "waiting" | "blocked" | "stopped" | "failed" | "done";

/**
 * Where a chat is: waiting on you (it, or a background agent of its, asks you something); working (busy, or its background
 * agents are, whose reports start its next turn); stopped (and by whom); failed; blocked on its parent; or done.
 */
export function stateOf(chat: Thread): AgentState {
  if (pendingRequests().some((r) => r.threadId === chat.id)) return "waiting";
  if (isBusy(chat.id) || (runningSubagents()[chat.id] ?? 0) > 0) return "working";
  if (chat.stopped) return "stopped";
  if (replyFailed(chat.id)) return "failed";
  return blockerOf(chat) ? "blocked" : "done";
}

/** Read only the current reply. A parent instruction starts a new turn, so an old blocker can't be sent again. */
function blockerOf(chat: Thread): string | null {
  const last = chat.messages.at(-1);
  if (chat.role !== "background" || last?.role !== "assistant") return null;
  for (const part of last.parts ?? []) {
    if (part.type !== "tool-message_parent" && !(part.type === "dynamic-tool" && part.toolName === "message_parent")) continue;
    if (part.state !== "output-available") continue;
    const { blocker, needed } = fieldsOf(part.input);
    if (typeof blocker === "string" && typeof needed === "string") return `Blocked: ${blocker}\nNeed: ${needed}`;
  }
  return null;
}

/** Saved message text also contains progress before tool calls. Only the final answer goes to the parent. */
function backgroundResult(chat: Thread, state: AgentState): string {
  const last = chat.messages.at(-1);
  if (state !== "done" || last?.role !== "assistant") return "";
  const answer: string[] = [];
  for (const part of last.parts ?? []) {
    if ("toolCallId" in part) answer.length = 0;
    if (part.type === "text") answer.push(part.text);
  }
  return clip(last.parts?.length ? answer.join("\n\n").trim() : last.text, 2000);
}

/**
 * A chat's children, oldest first: those it started (`parentId`); a task's own chat's, its task's agents from before agents had
 * parents too (on its branches, or linked to it).
 */
export async function childrenOf(store: Store, chat: Thread): Promise<Thread[]> {
  const { branches } = await store.layout();
  const ofTask = (t: Thread) => !chat.role && t.role === "agent" && (t.taskId === chat.id || (!!t.worktreePath && !!chat.worktreePath && branches[t.worktreePath] === chat.worktreePath));
  return (await store.threads()).filter((t) => !t.archivedAt && (t.parentId === chat.id || (!t.parentId && ofTask(t)))).sort((a, b) => a.createdAt - b.createdAt);
}

/** Its agents' tabs' names (Agent 1, 2…, oldest first, as its task's tabs have them). */
export const tabNamesOf = (children: Thread[]): Map<string, string> => new Map(children.filter((c) => c.role === "agent").map((c, i) => [c.id, `Agent ${i + 1}`]));

/** One of `chat`'s children, by its ID, its title, its tab's name (Agent 1) or its branch: just one, or it says why not. */
export async function findChild(store: Store, chat: Thread, name: string): Promise<Thread> {
  const children = await childrenOf(store, chat);
  const tabs = tabNamesOf(children);
  const found = children.filter((c) => c.id === name || c.title === name || tabs.get(c.id) === name || (c.role === "agent" && c.worktreeLabel === name));
  if (found.length > 1) throw new Error(`More than one of your agents is called ${name}: give its id (list_agents).`);
  const [child] = found;
  if (!child) throw new Error(`You have no agent ${name}: list_agents lists yours.`);
  return child;
}

const UP = ["your parent", "your parent's parent"];
const DOWN = ["you", "your child", "your child's child"];

/**
 * A chat's family (list_agents' family): every chat down from the one its line of parents starts at, but it, each by how it's
 * related to it, and who started it.
 */
export async function familyOf(store: Store, me: Thread): Promise<{ chat: Thread; relation: string }[]> {
  const up: Thread[] = [];
  for (let id = me.parentId; id && up.length < 10; ) {
    const parent = await store.thread(id);
    if (!parent || parent.archivedAt) break;
    up.push(parent);
    id = parent.parentId;
  }
  const relationOf = (chat: Thread, chain: string[]) => {
    const above = up.findIndex((u) => u.id === chat.id);
    if (above >= 0) return UP[above] ?? "your ancestor";
    const mine = chain.indexOf(me.id);
    if (mine >= 0) return DOWN[chain.length - 1 - mine] ?? "your descendant";
    return chain.at(-2) === me.parentId ? "your sibling" : "in your family";
  };
  const family: { chat: Thread; relation: string }[] = [];
  const walk = async (chat: Thread, chain: string[]): Promise<void> => {
    if (chat.id !== me.id) family.push({ chat, relation: relationOf(chat, chain) });
    for (const child of await childrenOf(store, chat)) if (!chain.includes(child.id)) await walk(child, [...chain, child.id]);
  };
  const root = up.at(-1) ?? me;
  await walk(root, [root.id]);
  return family;
}

/**
 * A chat's own worktree, if it has one (an agent's branch; a background agent's own, not its parent's): its branch, the commits
 * on it its parent's branch hasn't, and its uncommitted files.
 */
async function ownBranch(store: Store, chat: Thread, parent: Thread | null) {
  const worktree = chat.worktreePath;
  const base = chat.role === "agent" ? ((await store.layout()).branches[worktree ?? ""] ?? parent?.worktreePath) : parent?.worktreePath;
  if (!worktree || !base || worktree === base || (chat.role === "background" && !isBackgroundWorktree(worktree))) return {};
  const branch = chat.worktreeLabel;
  const [ahead, status] = await Promise.all([git(base, "rev-list", "--count", `HEAD..${branch}`).catch(() => "0"), git(worktree, "status", "--porcelain").catch(() => "")]);
  return { branch, worktree, commitsAhead: Number(ahead.trim()) || 0, uncommitted: status.split("\n").filter(Boolean).length };
}

/**
 * A child as list_agents has it (and its report): its ID, names, kind, how it's related (family) and how it stands, its
 * background agents at work, its recap and its final message, its chat's link (an agent's) and previews, and its own
 * worktree's branch, commits and uncommitted files, if it has one.
 */
export async function describe(store: Store, chat: Thread, more: { relation?: string | undefined; tab?: string | undefined } = {}) {
  const parent = chat.parentId ? await store.thread(chat.parentId) : null;
  return {
    id: chat.id,
    agent: chat.title,
    ...(more.tab && { tab: more.tab }),
    kind: chat.role === "background" ? "background agent" : "agent",
    ...(more.relation && { relation: more.relation, startedBy: parent?.title ?? null }),
    ...standing(chat),
    link: chat.role === "background" ? null : chatLink(chat.title, chat.id),
    previews: await previewsOf([chat.id]),
    ...(await ownBranch(store, chat, parent)),
  };
}

/** How a child stands: its state (who stopped it, if it's stopped), its background agents at work, its recap and its final message (and whether it ran out of steps). */
function standing(chat: Thread) {
  const state = stateOf(chat);
  const background = chat.role === "background";
  const last = background ? chat.messages.at(-1) : [...chat.messages].reverse().find((m) => m.role === "assistant");
  return {
    state,
    ...(state === "blocked" && { blocker: blockerOf(chat) }),
    ...(state === "stopped" && chat.stopped && { stoppedBy: chat.stopped.by }),
    backgroundAgentsWorking: runningSubagents()[chat.id] ?? 0,
    recap: background ? null : chat.recap ?? null,
    finalMessage: background ? backgroundResult(chat, state) : clip(last?.text ?? "", 4000),
    ...(last?.ranOut && { ranOutOfSteps: true }),
  };
}
type Described = Awaited<ReturnType<typeof describe>>;

/** What it's called in its parent's chat: a background agent's says so ("Background agent Read the docs"). */
const nameOf = (chat: Thread) => (chat.role === "background" ? `Background agent ${chat.title}` : chat.title);
const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
const quoted = (text: string) => text.trim().replace(/^/gm, "> ");
/** How a turn of its that ended by itself ended, in its report's first line. */
const ENDS: Partial<Record<AgentState, string>> = { failed: ENDED.failed, waiting: ENDED.waiting };

/** Who a report or line's of: an agent's chat's link (its tab opens from it), a background agent's ID. */
const whose = (chat: Thread, d: { link: string | null }) => (d.link ? `- Chat: ${d.link}` : `- Id: ${chat.id}`);

/** A child's report: how its turn ended, whose it is, its branch and previews, its recap, then its final message. */
function reportOf(chat: Thread, d: Described): string {
  const last = chat.role === "background" ? d.finalMessage : [...chat.messages].reverse().find((m) => m.role === "assistant")?.text ?? "";
  return [
    `[agent report] ${nameOf(chat)} ${ENDS[d.state] ?? ENDED.done}`,
    "",
    whose(chat, d),
    ...(d.previews.length > 0 ? [`- Previews: ${d.previews.map((p) => p.link).join(", ")}`] : []),
    ...(d.branch !== undefined ? [`- Branch: ${d.branch} (${counted(d.commitsAhead, "commit")} your branch doesn't have, ${counted(d.uncommitted, "uncommitted file")})`] : []),
    ...(d.recap ? ["", "Its recap:", "", quoted(d.recap)] : []),
    ...(last.trim() ? ["", "Its final message:", "", quoted(clip(last, 20_000))] : []),
    ...(d.ranOutOfSteps ? ["", "[It ran out of steps before it finished.]"] : []),
  ].join("\n");
}

/** A child's message to its parent as it works (message_parent): "[agent report] Add the page says", whose, then its words quoted. */
export const saysText = (chat: Thread, message: string): string =>
  [`[agent report] ${nameOf(chat)} ${SAYS}`, "", whose(chat, { link: chat.role === "background" ? null : chatLink(chat.title, chat.id) }), "", "Its message:", "", quoted(message)].join("\n");

/** The chat that started it: its `parentId`'s; an agent's from before agents had parents, its task's own chat. */
export async function parentOf(store: Store, chat: Thread): Promise<Thread | null> {
  if (chat.parentId) return store.thread(chat.parentId);
  if (chat.role !== "agent") return null;
  if (chat.taskId) return store.thread(chat.taskId);
  const task = chat.worktreePath ? (await store.layout()).branches[chat.worktreePath] : undefined;
  return (task && (await store.threads()).find((t) => t.worktreePath === task && !t.role && !t.archivedAt)) || null;
}

/** A line for its parent, which wakes nothing: it was stopped by you, archived, deleted, or cut off as the app quit. */
const lineOf = (chat: Thread, how: string) => [`[agent report] ${nameOf(chat)} ${how}`, "", whose(chat, { link: chat.role === "background" ? null : chatLink(chat.title, chat.id) })].join("\n");

/**
 * The parent's reports held so far, all at once, once it's not busy (its own turn's end sends them: agentTurnEnded; it may
 * start more meanwhile) and none of the turns it began goes on (but one its own turn waits on).
 */
async function sendBatch(store: Store, parent: string): Promise<void> {
  if (isBusy(parent) || (await store.threads()).some((t) => t.parentId === parent && t.owed && !t.archivedAt && !waiting.has(t.id))) return;
  const batch = batches.get(parent) ?? [];
  batches.delete(parent);
  try {
    if (batch.length > 0) await reportAll(parent, batch);
  } finally {
    // In its chat now (or it's been shown what they'd say since: check_background).
    for (const r of batch) unreported.delete(r.of);
  }
}

const clearOwed = (store: Store, id: string) =>
  store.update(id, (t) => {
    delete t.owed;
  });

/**
 * A turn of a child's its parent began ended (`at`; `by`, who stopped it, if it was stopped): its report (held with the
 * others', or its wait's result), its line, or nothing yet if it goes on; then its parent, if its own turn waited only on it.
 */
async function settleOwed(store: Store, id: string, by: StopBy | null, at: number): Promise<void> {
  const chat = await store.thread(id);
  if (!chat?.owed || !chat.parentId) return;
  if (!by && stateOf(chat) === "working") return;
  // Recheck inside the write queue. A parent can send another instruction after the read above.
  if (!(await claimReport(store, chat, by))) return;
  const heard = waiting.get(id);
  waiting.delete(id);
  if (by) await stoppedTurn(chat, chat.parentId, { by, at, heard });
  else await sendResult(store, chat, chat.parentId, { at, heard });
  await sendBatch(store, chat.parentId);
  const parent = await store.thread(chat.parentId);
  if (parent?.owed && !isBusy(parent.id) && stateOf(parent) !== "working") await settleOwed(store, parent.id, null, Date.now());
}

/** A wait gets exactly one tool result. Otherwise a blocker goes straight through and only completions are batched. */
async function sendResult(store: Store, chat: Thread, parent: string, { at, heard }: { at: number; heard: ((report: string) => void) | undefined }): Promise<void> {
  const blocker = blockerOf(chat);
  if (blocker) {
    // A follow-up can block before a previous result has left the parent's batch.
    if (unreported.delete(chat.id)) batches.set(parent, (batches.get(parent) ?? []).filter((r) => r.of !== chat.id));
    const text = saysText(chat, blocker);
    return heard ? heard(text) : reportBlocker(parent, text);
  }
  if (!heard) unreported.add(chat.id);
  const text = reportOf(chat, await describe(store, chat));
  if (heard) return heard(text);
  const others = (batches.get(parent) ?? []).filter((r) => r.of !== chat.id);
  batches.set(parent, [...others, { of: chat.id, at, text }]);
}

function claimReport(store: Store, chat: Thread, by: StopBy | null) {
  const last = chat.messages.at(-1)?.id;
  return store.update(chat.id, (now) => {
    if (!now.owed || now.archivedAt || now.parentId !== chat.parentId) return false;
    if (isBusy(now.id) || now.messages.at(-1)?.id !== last || now.steers?.some((s) => s.app)) return false;
    if (!by && stateOf(now) === "working") return false;
    delete now.owed;
    return true;
  });
}

/** A child's turn its parent began, stopped: its wait told so; else, stopped by you, a line for its parent (its parent's own stop, nothing). */
async function stoppedTurn(chat: Thread, parent: string, o: { by: StopBy; at: number; heard: ((report: string) => void) | undefined }): Promise<void> {
  if (o.heard) o.heard(`${nameOf(chat)} was stopped${o.by === "you" ? " by the user" : ""}.`);
  else if (o.by === "you") await line(parent, chat.id, o.at, lineOf(chat, CUT.user));
}

/**
 * A chat's reply ended (main.ts): the reports held for it as it replied (agent/reports.ts), and its children's, if none goes on;
 * then, a background agent's, its commands stop with its turn; stopped, it's marked so, and by whom; a turn its parent began,
 * its report or line.
 */
export async function agentTurnEnded(threadId: string, outcome: ReplyOutcome): Promise<void> {
  const at = Date.now();
  await reportsHeld(threadId, outcome);
  const by = stopping.get(threadId) ?? "you";
  stopping.delete(threadId);
  const store = data.store;
  const chat = await store.thread(threadId);
  if (!chat) return;
  if (outcome === "stopped") await store.update(threadId, (t) => void (t.stopped = { at, by }));
  // Its children's reports, held while it was busy, if none of them goes on (stopped, they wake nothing).
  await sendBatch(store, threadId);
  if (chat.role === "background" && !isBusy(threadId)) stopCommandsOf(threadId);
  if (chat.owed) await settleOwed(store, threadId, outcome === "stopped" ? by : null, at);
}

/** stop_agent's, on a child whose turn hadn't started yet (asked for, not going): nothing ends, so it's no longer owed, and its parent's other reports go. */
export async function stoppedEarly(store: Store, id: string): Promise<void> {
  const chat = await store.thread(id);
  if (!chat?.owed || isBusy(id) || !chat.parentId) return;
  stopping.delete(id);
  await clearOwed(store, id);
  await sendBatch(store, chat.parentId);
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
 * kill_agent: a child and all under it (its children, theirs, and their side chats) stopped by its parent (so no report, no
 * line) and archived; its parent's other reports go, if they waited only on it.
 */
export async function killTree(store: Store, child: Thread): Promise<Thread[]> {
  const tree: Thread[] = [];
  const gather = async (chat: Thread): Promise<void> => {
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
  if (child.parentId) await sendBatch(store, child.parentId);
  return tree;
}

/** You archived or deleted a chat (threads.ts): a background agent's isn't one any more; a child its parent waits on leaves it a line. */
export async function cutOff(chat: Thread, how: "archived" | "deleted"): Promise<void> {
  forgetBackgroundChat(chat.id);
  const heard = waiting.get(chat.id);
  waiting.delete(chat.id);
  heard?.(`${nameOf(chat)} ${CUT[how]}.`);
  if (!chat.owed || !chat.parentId) return;
  if (how === "archived") await clearOwed(data.store, chat.id);
  await line(chat.parentId, chat.id, Date.now(), lineOf(chat, CUT[how]));
  await sendBatch(data.store, chat.parentId);
}

/** The app started (main.ts): its background agents' chats known; a turn a parent began that a quit cut off, stopped so, and a line for its parent. */
export async function afterRestart(store: Store): Promise<void> {
  const threads = await store.threads();
  knowBackgroundChats(threads);
  const at = Date.now();
  for (const chat of threads.filter((t) => t.owed && !t.archivedAt)) {
    await store.update(chat.id, (t) => {
      delete t.owed;
      t.stopped = { at, by: "quit" };
    });
    if (chat.parentId) await line(chat.parentId, chat.id, at, lineOf(chat, CUT.quit));
  }
}

/** A background agent's card in its parent's Background tab: at work while it's busy; then done, stopped or failed. */
function itemOf(chat: Thread): WorkItem {
  const busy = isBusy(chat.id);
  const ended = busy ? null : (chat.messages.at(-1)?.createdAt ?? chat.updatedAt);
  let exitCode: number | null = null;
  if (!busy) exitCode = replyFailed(chat.id) || chat.stopped ? 1 : 0;
  return { id: chat.id, kind: "agent", title: chat.title, toolCallId: chat.startCall ?? chat.id, background: !chat.waited, startedAt: chat.createdAt, endedAt: ended, exitCode, stopped: !busy && !!chat.stopped };
}

/** Each chat's background agents, as its Background tab lists them (AppState.work, beside its commands). */
export async function backgroundWork(store: Store): Promise<Record<string, WorkItem[]>> {
  const work: Record<string, WorkItem[]> = {};
  for (const chat of await store.threads()) if (chat.role === "background" && chat.parentId && !chat.archivedAt) (work[chat.parentId] ??= []).push(itemOf(chat));
  return work;
}

/** A background agent's page (WorkView): its card, and its chat as it is, the reply it's writing too. */
export async function backgroundLog(store: Store, parent: string, id: string): Promise<WorkLog | null> {
  const chat = await store.thread(id);
  if (chat?.role !== "background" || chat.parentId !== parent) return null;
  const messages = chat.messages.map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text" as const, text: m.text }] }));
  const going = liveReply(id);
  return { item: itemOf(chat), output: "", log: null, chat: going ? [...messages, going] : messages };
}

/** Your Stop on a background agent's card: its turn stopped (by you), once it's ended; false if it's no background agent of `parent`'s. */
export async function stopBackground(store: Store, parent: string, id: string): Promise<boolean> {
  const chat = await store.thread(id);
  if (chat?.role !== "background" || chat.parentId !== parent) return false;
  await interrupt(id);
  return true;
}
