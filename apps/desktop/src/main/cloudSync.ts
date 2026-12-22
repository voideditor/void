import type { UIMessage } from "ai";
import { existsSync } from "node:fs";
import { taskStatus } from "../shared/kanban";
import { isAside, isHiddenChat, type Team, type Thread, type ThreadHead, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { ok, type Cloud } from "./account";
import { installId } from "./analytics";
import { asAgentChat, asAgentInfo } from "./agent/plainChatHistory";
import { runningSubagents } from "./backgroundChats";
import { rateDelay, sharingBatches, SharingLimits } from "./cloudLimits";
import { sharedParts, trimmed } from "./sharedTranscript";
import { store } from "./data";
import { gitHubProjects } from "./gitHubRepos";
import { rememberCompletedTask } from "./memoryExtraction";
import { pendingRequests } from "./requests";
import { acknowledgeSends, checkTeamSync, prepareAdmitted, syncRefused, type SyncPlan } from "./teamSync";
import type { Layout } from "./store";
import type { TeamProject } from "./teamProjects";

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
type Query = PromiseLike<{ data: unknown; error: null } | { error: { message: string } }>;
type Ids = PromiseLike<{ data: { id: string; seq?: number }[]; error: null } | { error: { message: string } }>;

/** The most rows Supabase's API gives at once (its max_rows), so what the cloud has is read a page at a time. */
const PAGE = 1000;
/** Rows taken down at once: their ids are in the request's URL, which its gateway takes only so long. */
const GONE_AT_ONCE = 100;

/**
 * What was last sent of each row, as JSON, so only what changed goes again: tasks, each task's chats, each chat's messages
 * (only a message’s seq for rows already in the cloud at startup, keptOf).
 */
const sentTasks = new Map<string, string>();
const sentChats = new Map<string, Map<string, string>>();
const sentMessages = new Map<string, Map<string, string>>();
/** Each of this computer's shared tasks' rank, as the cloud last had it (sent from here, or dragged by the team). */
export const sentRanks = new Map<string, string>();
/** The tasks up from here, as the server last said: null until it's asked again. */
let lastSharing: Set<string> | null = null;
/** Each chat's reply going, and when it was first sent: its row's time, so the row changes only as the reply grows. */
const goingSince = new Map<string, { id: string; at: number }>();
/** Each chat's version (Store.versionOf) whose messages were all sent: not read from its file again till it changes. */
const sentVersions = new Map<string, number>();
const projectRows = new Map<string, { id: Promise<string>; cutoff?: number }>();
const statuses = new Map<string, { at: number; status: Promise<Record<string, WorktreeStatus>> }>();
/** What's gone wrong sharing, as it was last said: a round's (""), or a task's (its id). */
const wrong = new Map<string, unknown>();
const limits = new SharingLimits();
let sending: AbortController | null = null;
const cancelled = new Error("Sharing session changed.");
const checkSession = () => sending?.signal.throwIfAborted();

export const why = (err: unknown) => (err instanceof Error ? err.message : err);
const iso = (ms: number) => new Date(ms).toISOString();
const branch = (chat: ThreadHead) => chat.worktreeLabel || null;
export const isSent = (taskId: string) => sentTasks.has(taskId);

/** Sent again from scratch: all of it (another account's, perhaps, to what it can see), or which tasks are up (another team's). */
export function forgetSent(all: boolean): void {
  lastSharing = null;
  if (!all) return;
  sending?.abort(cancelled);
  for (const kept of [sentTasks, sentChats, sentMessages, sentRanks, goingSince, sentVersions, projectRows, wrong]) kept.clear();
}

/** A restored copy must not take over a different installation's route. Older chats can lack either field. */
export function hostedHere(s: Session, thread: ThreadHead): boolean {
  return (!thread.creator || thread.creator.id === s.me.id) && (!thread.deviceId || thread.deviceId === installId());
}

/** A worktree and its branches can be archived without marking any chat archived: its worktree's, or (a branch's) its task's. */
function inArchivedWorktree({ worktreePath: path }: ThreadHead, { archivedWorktrees, branches }: Layout): boolean {
  const task = path ? branches[path] : undefined;
  return !!path && (archivedWorktrees.includes(path) || (task !== undefined && archivedWorktrees.includes(task)));
}

export function availableWorktree(chat: ThreadHead, layout: Layout): boolean {
  const path = chat.worktreePath;
  if (!path) return true;
  const task = layout.branches[path];
  return !inArchivedWorktree(chat, layout) && existsSync(path) && (!task || existsSync(task));
}

/** Don't publish a deleted project's tasks into its replacement or wake them with a chat message. */
export function afterProjectCutoff({ root, repo }: LocalTask, active: string | null, chat: ThreadHead = root): boolean {
  const cutoff = projectRows.get(`${root.teamId ?? active}\n${repo}`)?.cutoff;
  return cutoff === undefined || Math.min(root.createdAt, chat.createdAt) > cutoff;
}

/** This computer's shared tasks, grouped as its Kanban groups them (Kanban.tsx's kanbanTasks), in projects on GitHub. */
export async function sharedTasks(threads: ThreadInfo[]) {
  const [layout, projects] = await Promise.all([store.layout(), gitHubProjects()]);
  const { branches } = layout;
  return projects.flatMap(({ project, repo }) => {
    // A side chat is no task's, nor any of its chats (docs/design.md, A side chat); nor is a PR review's, or a reviewer agent's from before.
    // Nor an archived task's, its worktree archived: archived tasks stay off the team (docs/design.md, Team limits), so it's
    // taken down as it's archived, and sent again as it's restored (the user's call, Dec 21, on one stuck on another copy's board).
    const open = threads.filter((t) => t.projectId === project.id && !t.archivedAt && !inArchivedWorktree(t, layout) && !isAside(t) && !isHiddenChat(t));
    const first = (worktree: string) => open.filter((t) => t.worktreePath === worktree).sort((a, b) => a.createdAt - b.createdAt).at(0);
    // A task's first chat: alone without a worktree (Unassigned), else the oldest in a worktree that isn't a branch; its
    // agents, its branches' first chats.
    // A task with no worktree's agents link to its own chat (taskId): theirs, not tasks of their own.
    const roots = open.filter((t) => t.visibility === "shared" && !t.taskId && (t.worktreePath === null || (!Object.hasOwn(branches, t.worktreePath) && first(t.worktreePath) === t)));
    return roots.map((root) => {
      const ofTask = Object.entries(branches).filter(([, task]) => task === root.worktreePath);
      const linked = open.filter((t) => t.taskId === root.id);
      return { root, project, repo, layout, agents: [...ofTask.flatMap(([branch]) => first(branch) ?? []), ...linked].sort((a, b) => a.createdAt - b.createdAt) };
    });
  });
}

/** A chat taken down here, its messages with it: shared again, it's all sent again. */
function forgetChat(id: string): void {
  sentMessages.delete(id);
  goingSince.delete(id);
  sentVersions.delete(id);
}

/**
 * What was last sent of a task's chats, or a chat's messages; as this run first sends them, what the cloud has of them (`read`,
 * a page): sent by a run before, each goes again, or is taken down if it's gone here, as its place may be one here needs (a
 * message's seq: a reply cut off as the app quit, a message since gone, those after it a place on).
 */
async function keptOf(sent: Map<string, Map<string, string>>, id: string, read: (from: number, to: number) => Ids): Promise<Map<string, string>> {
  const known = sent.get(id);
  if (known) return known;
  const kept = new Map<string, string>();
  for (let from = 0; ; from += PAGE) {
    checkSession();
    const rows = ok(await read(from, from + PAGE - 1));
    for (const row of rows) kept.set(row.id, row.seq === undefined ? "" : JSON.stringify({ seq: row.seq }));
    if (rows.length < PAGE) break;
  }
  sent.set(id, kept);
  return kept;
}

/** Rows as they are here: those gone here taken down first (`remove`), so their places are free, then those changed. */
async function sync<R extends { id: string }>(kept: Map<string, string>, rows: R[], upsert: (rows: R[]) => Query, remove?: (ids: string[]) => Query): Promise<void> {
  const ids = new Set(rows.map((row) => row.id));
  const gone = remove ? [...kept.keys()].filter((id) => !ids.has(id)) : [];
  for (let i = 0; remove && i < gone.length; i += GONE_AT_ONCE) {
    const some = gone.slice(i, i + GONE_AT_ONCE);
    checkSession();
    ok(await remove(some));
    for (const id of some) kept.delete(id);
  }
  const fresh = rows.filter((row) => kept.get(row.id) !== JSON.stringify(row));
  for (const batch of sharingBatches(fresh, kept)) {
    checkSession();
    ok(await upsert(batch));
    for (const row of batch) kept.set(row.id, JSON.stringify(row));
  }
}

/** Deleting a project replaces its id. Never upload its old chats into the replacement, even after an explicit re-add. */
export function replaceProjectRow(row: TeamProject): void {
  const cutoff = row.removed_at ? Infinity : Date.parse(row.deleted_before ?? "");
  projectRows.set(`${row.org_id}\n${row.repo}`, { id: Promise.resolve(row.id), cutoff });
}

/** The team's project for the repository, made if it hasn't got one. */
export function projectRow({ client }: Session, team: string, repo: string, name: string): Promise<string> {
  const key = `${team}\n${repo}`;
  const known = projectRows.get(key);
  if (known) return known.id;
  const find = () => client.from("projects").select("id").eq("org_id", team).eq("repo", repo);
  const made = (async () => {
    const existing = ok(await find().maybeSingle());
    if (existing) return existing.id;
    const added = await client.from("projects").insert({ org_id: team, repo, name }).select("id").single();
    // Someone in the team added it meanwhile: theirs (members can add projects, not change them).
    return (added.error?.code === "23505" ? ok(await find().single()) : ok(added)).id;
  })();
  made.catch(() => { if (projectRows.get(key)?.id === made) projectRows.delete(key); });
  projectRows.set(key, { id: made });
  return made;
}

/** The team's project for the repository, if it has one: not made by looking. */
export async function existingProjectRow({ client }: Session, team: string, repo: string): Promise<string | undefined> {
  const known = projectRows.get(`${team}\n${repo}`);
  if (known) return known.cutoff === Infinity ? undefined : known.id;
  return ok(await client.from("projects").select("id").eq("org_id", team).eq("repo", repo).maybeSingle())?.id;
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
const idle = ({ shared, unshared }: Session) => !shared?.length && !(unshared?.length && !lastSharing) && !lastSharing?.size;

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
  } catch (err) {
    if (err === cancelled) return;
    limits.defer(account, key, err);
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
  const sharing = new Set(tasks.filter(({ root }) => shared.has(root.teamId ?? active ?? "")).map(({ root }) => root.id));
  // What's up is the server's to say (one may have stopped being shared while the app was closed): asked as the account
  // or team changes, then only when one here stops being shared.
  const ask = !lastSharing || [...lastSharing].some((id) => !sharing.has(id));
  lastSharing = !ask || (await takeDown(s, sharing)) ? sharing : null;
  // Paused tasks must stay in sharing above. Otherwise takeDown would delete their shared history.
  const pending = threads.filter((t) => t.pendingTeamSends?.length && hostedHere(s, t));
  for (const id of shared) {
    checkSession();
    const own = tasks.filter(({ root }) => (root.teamId ?? active) === id && hostedHere(s, root))
      .map((task) => ({ ...task, agents: task.agents.filter((agent) => hostedHere(s, agent) && (!agent.teamId || agent.teamId === id)) }));
    const waiting = pending.filter((t) => t.teamId === id);
    if ((!own.length && !waiting.length) || limits.paused(s.me.id, id)) continue;
    // Its tasks' chats read now (but those paused): what its reservations are made of, and what's sent.
    const read = await snapshotOf(own.filter((task) => !limits.paused(s.me.id, task.root.id)), snapshot, replying);
    const sends = waiting.map((t) => asRead(t, { read }));
    await tried(s.me.id, id, "couldn't check team sync:", shareTeam(s, own, sends, { team: id, deps: snapshot, replying, read }));
  }
}

async function shareTeam(s: Session, tasks: LocalTask[], sends: ThreadHead[], snapshot: Omit<Upload, "plan">) {
  const shared = new Set(tasks.flatMap(({ root, agents }) => [root.id, ...agents.map((a) => a.id)]));
  if (!sending) return;
  const plan = await checkTeamSync(s, snapshot.team, sends, { shared, signal: sending.signal });
  if (plan.seats && !plan.accepted.size) return;
  for (const task of tasks) {
    checkSession();
    const chats = [task.root, ...task.agents].map((t) => asRead(t, snapshot));
    if (plan.seats && !chats.some((t) => t.pendingTeamSends?.some(({ id }) => plan.accepted.has(id)))) continue;
    if (limits.paused(s.me.id, task.root.id)) continue;
    await tried(s.me.id, task.root.id, "couldn't share a task:", publish(s, task, { ...snapshot, plan }));
  }
  checkSession();
  await acknowledgeSends(sends.filter((t) => !shared.has(t.id)), plan.accepted);
}

/** A shared chat as a round sends it, read as the round starts: its rows, its version then, and (with sends waiting) it whole. */
type Read = { version: number; rows: ReturnType<typeof messageRows>; whole: Thread | null };
type Upload = { team: string; deps: Deps; replying: ReadonlySet<string>; read: ReadonlyMap<string, Read>; plan: SyncPlan };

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
  for (const { root, agents } of tasks) {
    for (const [i, chat] of [root, ...agents].entries()) {
      const waiting = (chat.pendingTeamSends?.length ?? 0) > 0;
      if (!waiting && sentMessages.has(chat.id) && sentAsIs(chat, replying)) continue;
      const saved = await store.whole(chat.id, { keep: false });
      if (!saved) continue;
      // Its agents' as agents' chats are (asAgentChat).
      const whole = i > 0 ? asAgentChat(saved) : saved;
      read.set(chat.id, { version: store.versionOf(chat), rows: messageRows(whole, deps, replying), whole: waiting ? whole : null });
    }
  }
  return read;
}

async function publish(s: Session, task: LocalTask, upload: Upload) {
  try {
    await sendTask(s, task, upload);
    checkSession();
    await acknowledgeSends([task.root, ...task.agents].map((t) => asRead(t, upload)), upload.plan.accepted);
  } catch (error) {
    if (error === cancelled || syncRefused(s, upload.team, error)) return;
    // A lost response can hide a successful write. Re-read just this subtree before
    // reconciling a later snapshot. Explicit quota refusals never committed.
    if (rateDelay(error) === null && !(error instanceof Error && "code" in error && error.code === "PT413")) {
      forgetTask(task.root.id);
      for (const agent of task.agents) forgetChat(agent.id);
    }
    throw error;
  }
}

function forgetTask(id: string) {
  sentTasks.delete(id);
  sentRanks.delete(id);
  forgetChat(id);
  for (const chat of sentChats.get(id)?.keys() ?? []) forgetChat(chat);
  sentChats.delete(id);
}

/**
 * Whether all went. On the teams this computer shares with (sharing.ts), and those whose owners keep them local (nothing of
 * theirs stays up); another team's tasks are left as they are (from a server without the switch, one this computer didn't
 * say yes to: another computer of the account's may share with it).
 */
async function takeDown({ client, me, device, shared = [], unshared = [] }: Session, sharing: Set<string>): Promise<boolean> {
  const up: { id: string }[] = [];
  for (let from = 0; ; from += PAGE) {
    checkSession();
    const own = client.from("tasks").select("id").eq("creator_id", me.id).in("org_id", [...shared, ...unshared]);
    const mine = device ? own.or(`device_id.eq.${device},device_id.is.null`) : own.is("device_id", null);
    const page = ok(await mine.order("id").range(from, from + PAGE - 1));
    up.push(...page);
    if (page.length < PAGE) break;
  }
  let all = true;
  for (const { id } of up.filter((row) => !sharing.has(row.id))) {
    checkSession();
    // Even without an acknowledgment a cascading delete may have succeeded.
    forgetTask(id);
    try {
      ok(await client.from("tasks").delete().eq("id", id));
    } catch (err) {
      all = false;
      console.error("couldn't take down a task:", why(err));
      if (limits.defer(me.id, "", err)) return false;
    }
  }
  return all;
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
  const chats = [root, ...agents.map(asAgentInfo)];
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
  // Only after the shared chat itself made it to the cloud. Neither sharing nor the task waits for extraction.
  if (team === s.current) void rememberCompletedTask(root, task.status, s.me.id);
  if (team === s.current) memoriesUp(s, team, task.project_id, root);
  // Last, so nothing else waits on it.
  await sendRank(s, root);
}

/** Its memories made on this Mac before its project was on the team's list: up with it now (memories.ts moveUp). */
function memoriesUp(s: Session, team: string, id: string, root: ThreadHead): void {
  const here = root.projectId;
  if (!here) return;
  void import("./memories.js").then(({ moveUp }) => moveUp(s, { team, id, here }, root.id))
    .catch((err: unknown) => console.error("couldn't move a session's memories to its team:", why(err)));
}

async function sendChats(client: Cloud, chats: ThreadInfo[], root: ThreadInfo, { deps, read, plan }: Upload) {
  const chatRows = chats.map((chat, i) => ({
    id: chat.id, task_id: root.id, mode: chat.mode ?? "chat", conversation_id: chat.conversationId ?? null, kind: i === 0 ? ("manager" as const) : ("agent" as const), ordinal: i, title: chat.title, branch: branch(chat),
  }));
  const keptChats = await keptOf(sentChats, root.id, (from, to) => client.from("task_chats").select("id").eq("task_id", root.id).order("id").range(from, to));
  // Ordinary batches omit via_chat (including before the migration). Mixed batches default it to false, not null.
  const upsert = (rows: ReturnType<typeof messageRows>) => client.from("messages").upsert(rows, { defaultToNull: false });
  // The batch that reaches the limit can contain messages on both sides of it. Only add
  // the admitted human rows, never their subsequent replies or deletes inferred from a partial list.
  if (plan.seats) {
    for (const chat of chats) {
      const whole = read.get(chat.id)?.whole;
      const rows = whole ? messageRows(whole, deps, new Set()).filter((message) => message.role === "user" && plan.accepted.has(message.id)) : [];
      if (!whole || !rows.length) continue;
      await sync(keptChats, chatRows.filter((r) => r.id === chat.id), (batch) => client.from("task_chats").upsert(batch));
      const kept = await keptMessages(client, chat.id);
      const fresh = await prepareAdmitted({ client, checkSession }, whole, kept, rows);
      await sync(kept, fresh, upsert);
    }
    return;
  }
  await sync(keptChats, chatRows, (rows) => client.from("task_chats").upsert(rows), (ids) => {
    for (const id of ids) forgetChat(id);
    return client.from("task_chats").delete().in("id", ids);
  });
  for (const chat of chats) {
    // Only those read as the round started: changed since they were all sent.
    const now = read.get(chat.id);
    if (!now) continue;
    const kept = await keptMessages(client, chat.id);
    await sync(kept, now.rows, upsert, (ids) => client.from("messages").delete().in("id", ids));
    sentVersions.set(chat.id, now.version);
  }
}

const keptMessages = (client: Cloud, id: string) =>
  keptOf(sentMessages, id, (from, to) => client.from("messages").select("id,seq").eq("chat_id", id).order("id").range(from, to));

/** A task's rank, as it was dragged here: the cloud's to say from then on, once the team drags it (cloud.ts ownRank). */
async function sendRank({ client }: Session, { id, rank }: ThreadHead): Promise<void> {
  if (!rank || sentRanks.get(id) === rank) return;
  ok(await client.rpc("set_task_ranks", { ranks: [{ id, rank }] }));
  sentRanks.set(id, rank);
}

export function messageRows(chat: Thread, deps: Deps, replying: ReadonlySet<string>) {
  const mode = chat.mode ?? "chat";
  let seq = 0;
  const rows = chat.messages.flatMap((m) => {
    const parts = sharedParts(m, mode);
    if (!parts.length) return [];
    return [{
      id: m.id, chat_id: chat.id, seq: seq++, role: m.role, parts, done: true, created_at: iso(m.createdAt),
      sender_id: m.sender?.id ?? null, inbox_id: m.inboxId ?? null, is_app: false,
      // Never publish a local source chat's id or title.
      ...(m.role === "user" && m.viaChat && { via_chat: true }),
    }];
  });
  const going = replying.has(chat.id) ? deps.liveReply(chat.id) : null;
  const parts = going ? trimmed(going.parts, "assistant", mode) : [];
  if (!going || !parts.length || chat.messages.some((m) => m.id === going.id || m.id.startsWith(going.id + "-"))) {
    goingSince.delete(chat.id);
    return rows;
  }
  const since = goingSince.get(chat.id);
  const at = since?.id === going.id ? since.at : Date.now();
  goingSince.set(chat.id, { id: going.id, at });
  return [...rows, { id: going.id, chat_id: chat.id, seq, role: "assistant", parts, done: false, created_at: iso(at), sender_id: null, inbox_id: null, is_app: false }];
}
