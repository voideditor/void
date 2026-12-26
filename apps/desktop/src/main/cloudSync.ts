import type { UIMessage } from "ai";
import { existsSync } from "node:fs";
import { taskStatus } from "../shared/kanban";
import { agentsIndex, lookup, sessionIdOf, subtreeOf } from "../shared/sessions";
import { isAside, isHiddenChat, type Team, type Thread, type ThreadHead, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { ok, type Cloud } from "./account";
import { installId } from "./analytics";
import { runningSubagents } from "./backgroundChats";
import { rateDelay, SharingLimits } from "./cloudLimits";
import { sharedParts, trimmed } from "./sharedTranscript";
import { store } from "./data";
import { gitHubProjects } from "./gitHubRepos";
import { forgetProjectRows, projectCutoff, projectRow } from "./projectRows";
import { pendingRequests } from "./requests";
import { rowSync } from "./rowSync";
import { acknowledgeSends, checkTeamSync, prepareAdmitted, syncRefused, type SyncPlan } from "./teamSync";
import type { Layout } from "./store";

export { gitHubProjects, projectRepo, repoOf } from "./gitHubRepos";

// This computer's shared tasks, sent to their teams as they change (cloud.ts follows the team's): each task, its chats and their
// messages, only what's changed since it was last sent.

/**
 * Signed in to an account and its teams; `device` is this computer's row in `devices`, which its tasks name. `shared`: the
 * teams this computer shares with (sharing.ts), the only ones anything of its goes up to; `ask`, one to ask about.
 */
export interface Session {
  client: Cloud;
  me: { id: string; name: string };
  teams: Team[];
  current: string | null;
  device: string | null;
  shared?: string[];
  ask?: Team | null;
  /** Those whose owners keep them local (sharing.ts): this computer's sessions on them are taken down. */
  unshared?: string[] | undefined;
}

/** What sharing needs of the app's replies and worktrees (main.ts gives it, as the app starts). */
export interface Deps {
  replying: () => string[];
  liveReply: (threadId: string) => UIMessage | null;
  status: (projectId: string) => Promise<Record<string, WorktreeStatus>>;
}

type LocalTask = Awaited<ReturnType<typeof sharedTasks>>[number];

/**
 * What was last sent of each row, as JSON, so only what changed goes again: tasks, each task's chats, each chat's messages
 * (only a message’s seq for rows already in the cloud at startup, keptOf). A chat that's moved to another task here is under
 * the one it left till it's sent as the other's, as its row is in the cloud.
 */
const sentTasks = new Map<string, string>();
const sentChats = new Map<string, Map<string, string>>();
const sentMessages = new Map<string, Map<string, string>>();
/** Each of this computer's shared tasks' rank, as the cloud last had it (sent from here, or dragged by the team). */
export const sentRanks = new Map<string, string>();
/** The tasks up from here, each its team, as the server last said: null until it's asked again. */
let lastUp: Map<string, string> | null = null;
/** Each chat's reply going, and when it was first sent: its row's time, so the row changes only as the reply grows. */
const goingSince = new Map<string, { id: string; at: number }>();
/** Each chat's version (Store.versionOf) whose messages were all sent: not read from its file again till it changes. */
const sentVersions = new Map<string, number>();
const statuses = new Map<string, { at: number; status: Promise<Record<string, WorktreeStatus>> }>();
/** What's gone wrong sharing, as it was last said: a round's (""), or a task's (its id). */
const wrong = new Map<string, unknown>();
const limits = new SharingLimits();
let sending: AbortController | null = null;
const cancelled = new Error("Sharing session changed.");
const checkSession = () => sending?.signal.throwIfAborted();
const { readAll, keptOf, clear, sync } = rowSync(checkSession);

export const why = (err: unknown) => (err instanceof Error ? err.message : err);
const iso = (ms: number) => new Date(ms).toISOString();
const branch = (chat: ThreadHead) => chat.worktreeLabel || null;
export const isSent = (taskId: string) => sentTasks.has(taskId);

/** Sent again from scratch: all of it (another account's, perhaps, to what it can see), or which tasks are up (another team's). */
export function forgetSent(all: boolean): void {
  lastUp = null;
  if (!all) return;
  sending?.abort(cancelled);
  for (const kept of [sentTasks, sentChats, sentMessages, sentRanks, goingSince, sentVersions, wrong]) kept.clear();
  forgetProjectRows();
}

/** A restored copy must not take over a different installation's route. Older chats can lack either field. */
export function hostedHere(s: Session, thread: ThreadHead): boolean {
  return (!thread.creator || thread.creator.id === s.me.id) && (!thread.deviceId || thread.deviceId === installId());
}

/** A worktree can be archived without marking a chat in it archived (one archived by its path, or before chats were). */
function inArchivedWorktree({ worktreePath: path }: ThreadHead, { archivedWorktrees }: Layout): boolean {
  return !!path && archivedWorktrees.includes(path);
}

export function availableWorktree(chat: ThreadHead, layout: Layout): boolean {
  const path = chat.worktreePath;
  return !path || (!inArchivedWorktree(chat, layout) && existsSync(path));
}

/** Don't publish a deleted project's tasks into its replacement or wake them with a chat message. */
export function afterProjectCutoff({ root, repo }: LocalTask, active: string | null, chat: ThreadHead = root): boolean {
  const cutoff = projectCutoff(root.teamId ?? active, repo);
  return cutoff === undefined || Math.min(root.createdAt, chat.createdAt) > cutoff;
}

/** This computer's shared tasks, grouped as its Kanban groups them (Kanban.tsx's rowsOf: by their links), in projects on GitHub. */
export async function sharedTasks(threads: ThreadInfo[]) {
  const [layout, projects] = await Promise.all([store.layout(), gitHubProjects()]);
  const byId = lookup(threads);
  return projects.flatMap(({ project, repo }) => {
    // A side chat is no task's, nor any of its chats (docs/design.md, A side chat); nor is a PR review's, or a reviewer agent's from before.
    // Nor an archived task's: archived tasks stay off the team (docs/design.md, Team limits), so it's taken down as it's
    // archived, and sent again as it's restored (the user's call, Dec 21, on one stuck on another copy's board).
    const open = threads.filter((t) => t.projectId === project.id && !t.archivedAt && !inArchivedWorktree(t, layout) && !isAside(t) && !isHiddenChat(t));
    // A session's own chat, and the agents under it at any depth, by their links, wherever each works.
    const roots = open.filter((t) => t.visibility === "shared" && sessionIdOf(t, byId) === t.id);
    const under = agentsIndex(open);
    return roots.map((root) => ({ root, project, repo, layout, agents: subtreeOf(open, root.id, under) }));
  });
}

/** A chat taken down here, its messages with it: shared again, it's all sent again. */
function forgetChat(id: string): void {
  sentMessages.delete(id);
  goingSince.delete(id);
  sentVersions.delete(id);
}

function statusOf(deps: Deps, projectId: string): Promise<Record<string, WorktreeStatus>> {
  let cached = statuses.get(projectId);
  if (!cached || Date.now() - cached.at > 10_000) {
    cached = { at: Date.now(), status: deps.status(projectId).catch(() => ({})) };
    statuses.set(projectId, cached);
  }
  return cached.status;
}

// For the checks (--mock-ai): the rounds gone so far (one skipped, another still going or no team picked, isn't one), so one
// can wait for whole rounds after what it changed: a round with nothing to send sends nothing to see.
const checks = process.argv.includes("--mock-ai");
declare global {
  var shareRounds: number | undefined;
}

/** Each task on its own, so one that can't be sent (its team left, say) holds up none of the others; one round at a time. */
/**
 * No team to share with, and nothing up to take down. With none, a round still goes to take down what's up: as the app starts
 * with a team that doesn't share (turned off while it was closed), or as the last one stops sharing.
 */
const idle = ({ shared, unshared }: Session) => !shared?.length && !(unshared?.length && !lastUp) && !lastUp?.size;

export async function sendShared(s: Session | null, deps: Deps): Promise<void> {
  if (sending || !s?.current || idle(s) || limits.paused(s.me.id, "")) return;
  const round = new AbortController();
  sending = round;
  try {
    await tried(s.me.id, "", "couldn't share:", upload(s, deps));
  } finally {
    sending = null;
    // An old in-flight response may have arrived after the account reset.
    if (round.signal.aborted) forgetSent(true);
  }
  if (checks) globalThis.shareRounds = (globalThis.shareRounds ?? 0) + 1;
}

/** `work` done; or what went wrong said, once: not again on every round (each 1.5 s) while it goes wrong the same way. */
async function tried(account: string, key: string, what: string, work: Promise<void>): Promise<void> {
  try {
    await work;
    wrong.delete(key);
    limits.went(account, key);
  } catch (err) {
    if (err === cancelled) return;
    if (!limits.defer(account, key, err)) limits.refused(account, key, err);
    if (wrong.get(key) !== why(err)) console.error(what, why(err));
    wrong.set(key, why(err));
  }
}

async function upload(s: Session, deps: Deps): Promise<void> {
  // Capture live replies before taking the transcript snapshot. During network awaits a new
  // local turn may already have started, and its reply belongs to a later sync pass.
  const replying = new Set(deps.replying());
  const replies = new Map([...replying].map((id) => [id, deps.liveReply(id)]));
  const snapshot = { ...deps, liveReply: (id: string) => replies.get(id) ?? null };
  const active = s.current;
  const threads = await store.threads();
  const tasks = (await sharedTasks(threads)).filter((task) => afterProjectCutoff(task, active));
  checkSession();
  // Only to the teams this computer shares with (sharing.ts): another team's sessions stay here.
  const shared = new Set(s.shared);
  const teamOf = ({ root }: LocalTask) => root.teamId ?? active ?? "";
  const own = new Map([...shared].map((id) => [id, tasks.filter((task) => teamOf(task) === id && hostedHere(s, task.root))
    .map((task) => ({ ...task, agents: task.agents.filter((agent) => hostedHere(s, agent) && (!agent.teamId || agent.teamId === id)) }))]));
  // Paused tasks must stay in here. Otherwise takeDown would delete their shared history.
  const here: Here = {
    tasks: new Map(tasks.filter((task) => shared.has(teamOf(task))).map((task) => [task.root.id, teamOf(task)])),
    chats: new Map([...own].flatMap(([id, ours]) => ours.flatMap(chatsIn).map((chat) => [chat.id, id]))),
    archived: new Set(threads.filter((t) => t.archivedAt).map((t) => t.id)),
  };
  await takeDown(s, here, false);
  const pending = threads.filter((t) => t.pendingTeamSends?.length && hostedHere(s, t));
  for (const [id, ours] of own) {
    checkSession();
    // One paused is left out till it's tried again: its chats not read, nor its sends asked about each round.
    const paused = ours.filter((task) => limits.paused(s.me.id, task.root.id));
    const held = new Set(paused.flatMap(chatsIn).map((chat) => chat.id));
    const waiting = pending.filter((t) => t.teamId === id && !held.has(t.id));
    if ((!ours.length && !waiting.length) || limits.paused(s.me.id, id)) continue;
    // Its tasks' chats read now: what its reservations are made of, and what's sent.
    const read = await snapshotOf(ours.filter((task) => !paused.includes(task)), snapshot, replying);
    const sends = waiting.map((t) => asRead(t, { read }));
    await tried(s.me.id, id, "couldn't check team sync:", shareTeam(s, ours, sends, { team: id, deps: snapshot, replying, read }));
  }
  await takeDown(s, here, true);
}

const chatsIn = ({ root, agents }: LocalTask) => [root, ...agents];

async function shareTeam(s: Session, tasks: LocalTask[], sends: ThreadHead[], snapshot: Omit<Upload, "plan" | "shared">) {
  const shared = new Set(tasks.flatMap(chatsIn).map((chat) => chat.id));
  if (!sending) return;
  const plan = await checkTeamSync(s, snapshot.team, sends, { shared, signal: sending.signal });
  if (plan.seats && !plan.accepted.size) return;
  for (const task of tasks) {
    checkSession();
    const chats = chatsIn(task).map((t) => asRead(t, snapshot));
    if (plan.seats && !chats.some((t) => t.pendingTeamSends?.some(({ id }) => plan.accepted.has(id)))) continue;
    if (limits.paused(s.me.id, task.root.id)) continue;
    await tried(s.me.id, task.root.id, "couldn't share a task:", publish(s, task, { ...snapshot, plan, shared }));
  }
  checkSession();
  await acknowledgeSends(sends.filter((t) => !shared.has(t.id)), plan.accepted);
}

/** A shared chat as a round sends it, read as the round starts: its rows, its version then, and (with sends waiting) it whole. */
type Read = { version: number; rows: ReturnType<typeof messageRows>; whole: Thread | null };
/** A team's round: `shared`, every chat of its shared tasks then, whichever task each is in now. */
type Upload = { team: string; deps: Deps; replying: ReadonlySet<string>; read: ReadonlyMap<string, Read>; plan: SyncPlan; shared: ReadonlySet<string> };

/** A chat's own fields as the round read it (its sends waiting then), else as listed. */
const asRead = (chat: ThreadHead, { read }: Pick<Upload, "read">): ThreadHead => read.get(chat.id)?.whole ?? chat;

/** Whether a chat's messages are as they were all sent: its version's (one known: an info as read), no reply of it going or just gone. */
function sentAsIs(chat: ThreadInfo, replying: ReadonlySet<string>): boolean {
  const version = store.versionOf(chat);
  return version > 0 && sentVersions.get(chat.id) === version && !replying.has(chat.id) && !goingSince.has(chat.id);
}

/**
 * A team's shared chats to send, read as its turn in the round starts, so what it reserves and sends is all of then (what's
 * said meanwhile is the next round's): those changed since they were all sent, with a reply going, or with sends waiting;
 * no other's file read (a round's every 1.5 s). Each kept as its rows (its words, never tool output); whole only with sends
 * waiting.
 */
async function snapshotOf(tasks: LocalTask[], deps: Deps, replying: ReadonlySet<string>): Promise<Map<string, Read>> {
  const read = new Map<string, Read>();
  for (const chat of tasks.flatMap(chatsIn)) {
    const waiting = (chat.pendingTeamSends?.length ?? 0) > 0;
    if (!waiting && sentMessages.has(chat.id) && sentAsIs(chat, replying)) continue;
    const whole = await store.whole(chat.id, { keep: false });
    if (!whole) continue;
    read.set(chat.id, { version: store.versionOf(chat), rows: messageRows(whole, deps, replying), whole: waiting ? whole : null });
  }
  return read;
}

async function publish(s: Session, task: LocalTask, upload: Upload) {
  try {
    await sendTask(s, task, upload);
    checkSession();
    await acknowledgeSends(chatsIn(task).map((t) => asRead(t, upload)), upload.plan.accepted);
  } catch (error) {
    if (error === cancelled || syncRefused(s, upload.team, error)) return;
    // A lost response can hide a successful write. Re-read just this subtree before
    // reconciling a later snapshot. Explicit quota refusals never committed.
    if (rateDelay(error) === null && !(error instanceof Error && "code" in error && error.code === "PT413")) {
      forgetTask(task.root.id);
      for (const chat of chatsIn(task)) forgetChat(chat.id);
    }
    throw error;
  }
}

/** A task taken down, or to be read again: the chats still its with it, not one that's gone to another. */
function forgetTask(id: string) {
  sentTasks.delete(id);
  sentRanks.delete(id);
  for (const chat of sentChats.get(id)?.keys() ?? [id]) forgetChat(chat);
  sentChats.delete(id);
}

/**
 * What's shared from here now: its tasks, each its team; the chats this computer sends, each the team it goes to; and the
 * chats archived here.
 */
type Here = { tasks: Map<string, string>; chats: Map<string, string>; archived: Set<string> };

/**
 * What the server has up from this computer. On the teams it shares with (sharing.ts), and those whose owners keep them local
 * (nothing of theirs stays up); another team's tasks are left as they are (from a server without the switch, one this
 * computer didn't say yes to: another computer of the account's may share with it).
 */
const tasksUp = ({ client, me, device, shared = [], unshared = [] }: Session) => readAll((from, to) => {
  const own = client.from("tasks").select("id, org_id").eq("creator_id", me.id).in("org_id", [...shared, ...unshared]);
  return (device ? own.or(`device_id.eq.${device},device_id.is.null`) : own.is("device_id", null)).order("id").range(from, to);
});

/**
 * Takes down what's up that isn't shared now, before a round's sends and again after them (`sent`). What's up is the server's
 * to say (one may have stopped being shared while the app was closed): asked as the account or team changes, then only when
 * one here stops being shared.
 *
 * A task's chats may be another's here now: it was moved under that one, or closed with an agent in its place. They go there
 * as that one's sent; taken down with their old task before then, what teammates sent them would be lost, and whose messages
 * are whose. So it stays up, with them alone, till they've gone, however long that one's paused. But made private, it's down
 * by the round's end.
 */
async function takeDown(s: Session, here: Here, sent: boolean): Promise<void> {
  const goes = (chat: string, team: string) => here.chats.get(chat) === team;
  const waits = (id: string, team: string) => goes(id, team) || here.archived.has(id);
  const emptying = ([id, team]: [string, string]) => {
    const chats = [...(sentChats.get(id)?.keys() ?? [])];
    return chats.length > 0 && waits(id, team) && chats.every((chat) => goes(chat, team));
  };
  if (!lastUp && sent) return;
  if (lastUp && [...lastUp].every((task) => here.tasks.has(task[0]) || emptying(task))) {
    lastUp = new Map([...lastUp, ...here.tasks]);
    return;
  }
  const up = new Map(here.tasks);
  let all = true;
  for (const { id, org_id: team } of (await tasksUp(s)).filter((row) => !here.tasks.has(row.id))) {
    checkSession();
    try {
      const chats = await chatsUp(s.client, id);
      if ((!sent || waits(id, team)) && [...chats.keys()].some((chat) => goes(chat, team))) {
        await clearChats(s.client, chats, (chat) => !goes(chat, team));
        up.set(id, team);
        continue;
      }
      // Even without an acknowledgment a cascading delete may have succeeded.
      forgetTask(id);
      ok(await s.client.from("tasks").delete().eq("id", id));
    } catch (err) {
      if (err === cancelled) throw err;
      all = false;
      // With no answer, what's left of it isn't known: read again.
      sentChats.delete(id);
      console.error("couldn't take down a task:", why(err));
      if (limits.defer(s.me.id, "", err)) break;
    }
  }
  lastUp = all ? up : null;
}

async function bindLegacyTask(root: ThreadHead, team: string) {
  if (!root.teamId || !root.deviceId) await store.update(root.id, (t) => {
    t.teamId ??= team;
    t.deviceId ??= installId();
  });
}

async function sendTask(s: Session, { root, agents, project, repo }: LocalTask, upload: Upload): Promise<void> {
  const { deps, replying, team, plan } = upload;
  checkSession();
  await bindLegacyTask(root, team);
  const status = root.worktreePath === null ? undefined : (await statusOf(deps, project.id))[root.worktreePath];
  checkSession();
  const chats = [root, ...agents];
  const progress = taskStatus(chats, { replying, requests: pendingRequests(), subagents: runningSubagents(), merge: status?.merge ?? "none" });
  const task = {
    id: root.id,
    project_id: await projectRow(s, team, repo, project.name),
    org_id: team,
    device_id: s.device,
    title: root.title,
    status: plan.seats && progress === "working" ? ("ready" as const) : progress,
    branch: branch(root),
    pr_number: status?.pr?.number ?? null,
    pr_url: status?.pr?.url ?? null,
    created_at: iso(root.createdAt),
    deleted_at: null,
  };
  const { client } = s;
  await sync(sentTasks, [task], (rows) => client.from("tasks").upsert(rows));
  await sendChats(client, chats, root, upload);
  checkSession();
  if (plan.seats) return;
  if (team === s.current) memoriesUp(s, team, task.project_id, root);
  // Last, so nothing else waits on it.
  await sendRank(s, root);
}

/** Its memories made on this Mac before its project was on the team's list: up with it now (memories.ts moveUp). */
function memoriesUp(s: Session, team: string, id: string, root: ThreadHead): void {
  const here = root.projectId;
  const key = `memories ${root.id}`;
  if (!here || limits.paused(s.me.id, key)) return;
  const moved = import("./memories.js").then(({ moveUp }) => moveUp(s, { team, id, here }, root.id));
  void tried(s.me.id, key, "couldn't move a session's memories to its team:", moved);
}

async function sendChats(client: Cloud, chats: ThreadInfo[], root: ThreadInfo, { deps, read, plan, shared }: Upload) {
  const chatRows = chats.map((chat, i) => ({
    id: chat.id, task_id: root.id, conversation_id: chat.conversationId ?? null, kind: i === 0 ? ("manager" as const) : ("agent" as const), ordinal: i, title: chat.title, branch: branch(chat),
  }));
  const kept = await chatsUp(client, root.id);
  // One that's come from another of these tasks (moved here, or its session was) has its row moved by this, its messages and
  // what teammates sent it with it: it's that one's no more. If no answer comes, it may be either's: sent again by whichever has it.
  const upsertChats = async (rows: typeof chatRows) => {
    const left = [...sentChats].flatMap(([task, its]) => (task === root.id ? [] : rows.filter((row) => its.has(row.id)).map((row) => ({ its, id: row.id }))));
    for (const { its, id } of left) its.set(id, "");
    const sent = await client.from("task_chats").upsert(rows);
    if (!sent.error) for (const { its, id } of left) its.delete(id);
    return sent;
  };
  // Ordinary batches omit via_chat (including before the migration). Mixed batches default it to false, not null.
  const upsert = (rows: ReturnType<typeof messageRows>) => client.from("messages").upsert(rows, { defaultToNull: false });
  // The batch that reaches the limit can contain messages on both sides of it. Only add
  // the admitted human rows, never their subsequent replies or deletes inferred from a partial list.
  if (plan.seats) {
    for (const chat of chats) {
      const whole = read.get(chat.id)?.whole;
      const rows = whole ? messageRows(whole, deps, new Set()).filter((message) => message.role === "user" && plan.accepted.has(message.id)) : [];
      if (!whole || !rows.length) continue;
      await sync(kept, chatRows.filter((r) => r.id === chat.id), upsertChats);
      const said = await messagesUp(client, chat.id);
      const fresh = await prepareAdmitted({ client, checkSession }, whole, said, rows);
      await sync(said, fresh, upsert);
    }
    return;
  }
  // One that's another of these tasks' now is that one's to move: deleted from here, it'd be gone from there too.
  await clearChats(client, kept, (id) => !shared.has(id));
  await sync(kept, chatRows, upsertChats);
  for (const chat of chats) {
    // Only those read as the round started: changed since they were all sent.
    const now = read.get(chat.id);
    if (!now) continue;
    const said = await messagesUp(client, chat.id);
    const ids = new Set(now.rows.map((row) => row.id));
    await clear(said, (id) => !ids.has(id), (gone) => client.from("messages").delete().in("id", gone));
    await sync(said, now.rows, upsert);
    sentVersions.set(chat.id, now.version);
  }
}

const chatsUp = (client: Cloud, task: string) =>
  keptOf(sentChats, task, (from, to) => client.from("task_chats").select("id").eq("task_id", task).order("id").range(from, to));
const clearChats = (client: Cloud, kept: Map<string, string>, gone: (id: string) => boolean) => clear(kept, gone, (ids) => {
  for (const id of ids) forgetChat(id);
  return client.from("task_chats").delete().in("id", ids);
});
const messagesUp = (client: Cloud, id: string) =>
  keptOf(sentMessages, id, (from, to) => client.from("messages").select("id,seq").eq("chat_id", id).order("id").range(from, to));

/** A task's rank, as it was dragged here: the cloud's to say from then on, once the team drags it (cloud.ts ownRank). */
async function sendRank({ client }: Session, { id, rank }: ThreadHead): Promise<void> {
  if (!rank || sentRanks.get(id) === rank) return;
  ok(await client.rpc("set_task_ranks", { ranks: [{ id, rank }] }));
  sentRanks.set(id, rank);
}

export function messageRows(chat: Thread, deps: Deps, replying: ReadonlySet<string>) {
  let seq = 0;
  const rows = chat.messages.flatMap((m) => {
    const parts = sharedParts(m);
    if (!parts.length) return [];
    return [{
      id: m.id, chat_id: chat.id, seq: seq++, role: m.role, parts, done: true, created_at: iso(m.createdAt),
      sender_id: m.sender?.id ?? null, inbox_id: m.inboxId ?? null, is_app: false,
      // Never publish a local source chat's id or title.
      ...(m.role === "user" && m.viaChat && { via_chat: true }),
    }];
  });
  const going = replying.has(chat.id) ? deps.liveReply(chat.id) : null;
  const parts = going ? trimmed(going.parts) : [];
  if (!going || !parts.length || chat.messages.some((m) => m.id === going.id || m.id.startsWith(going.id + "-"))) {
    goingSince.delete(chat.id);
    return rows;
  }
  const since = goingSince.get(chat.id);
  const at = since?.id === going.id ? since.at : Date.now();
  goingSince.set(chat.id, { id: going.id, at });
  return [...rows, { id: going.id, chat_id: chat.id, seq, role: "assistant", parts, done: false, created_at: iso(at), sender_id: null, inbox_id: null, is_app: false }];
}
