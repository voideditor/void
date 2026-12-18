import type { UIMessage } from "ai";
import { taskStatus } from "../shared/kanban";
import { isAside, isHiddenChat, type Team, type Thread, type WorktreeStatus } from "../shared/types";
import { ok, type Cloud } from "./account";
import { runningSubagents } from "./backgroundChats";
import { exec } from "./children";
import { store } from "./data";
import { rememberCompletedTask } from "./memoryExtraction";
import { pendingRequests } from "./requests";
import type { StoredProject } from "./store";

// This computer's shared tasks, sent to their teams as they change (cloud.ts follows the team's): each task, its chats and their
// messages, only what's changed since it was last sent.

/** Teammates read the chat, not every file it read: a tool call's input and output are cut to this, a text past 25 times it. */
const PART_CHARS = 4000;
const LIMITS = { input: PART_CHARS, output: PART_CHARS, text: PART_CHARS * 25 };

/** Signed in to an account that has teams; `device` is this computer's row in `devices`, which its tasks name. */
export interface Session {
  client: Cloud;
  me: { id: string; name: string };
  teams: Team[];
  current: string | null;
  device: string | null;
}

/** What sharing needs of the app's replies and worktrees (main.ts gives it, as the app starts). */
export interface Deps {
  replying: () => string[];
  liveReply: (threadId: string) => UIMessage | null;
  status: (projectId: string) => Promise<Record<string, WorktreeStatus>>;
}

type LocalTask = Awaited<ReturnType<typeof sharedTasks>>[number];
type Query = PromiseLike<{ data: unknown; error: null } | { error: { message: string } }>;
type Ids = PromiseLike<{ data: { id: string }[]; error: null } | { error: { message: string } }>;

/** The most rows Supabase's API gives at once (its max_rows), so what the cloud has is read a page at a time. */
const PAGE = 1000;
/** Rows taken down at once: their ids are in the request's URL, which its gateway takes only so long. */
const GONE_AT_ONCE = 100;

/**
 * What was last sent of each row, as JSON, so only what changed goes again: tasks, each task's chats, each chat's messages
 * ("" for a row the cloud had as this run first sent them, keptOf).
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
const projectRows = new Map<string, Promise<string>>();
const repos = new Map<string, Promise<string | null>>();
const statuses = new Map<string, { at: number; status: Promise<Record<string, WorktreeStatus>> }>();
/** What's gone wrong sharing, as it was last said: a round's (""), or a task's (its id). */
const wrong = new Map<string, unknown>();
let sending = false;

export const why = (err: unknown) => (err instanceof Error ? err.message : err);
const iso = (ms: number) => new Date(ms).toISOString();
const branch = (chat: Thread) => chat.worktreeLabel || null;
export const isSent = (taskId: string) => sentTasks.has(taskId);

/** As the cloud names it: github.com/owner/name, lowercase. */
export function repoOf(folder: string, refresh = false): Promise<string | null> {
  if (refresh) repos.delete(folder);
  const found =
    repos.get(folder) ??
    exec("git", ["remote", "get-url", "origin"], { cwd: folder }).then(({ stdout }) => {
      const match = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(stdout.trim());
      return match ? `github.com/${match[1]}/${match[2]}`.toLowerCase() : null;
    }, () => null);
  repos.set(folder, found);
  return found;
}

/** Disconnecting a local checkout must not take the project's shared tasks off the team. */
export const projectRepo = (project: StoredProject): Promise<string | null> =>
  project.path ? repoOf(project.path) : Promise.resolve(project.detachedRepo ?? null);

/** The projects here with a repository on GitHub. */
export async function gitHubProjects() {
  const found = [];
  for (const project of await store.projects()) {
    const repo = project.removedAt ? null : await projectRepo(project);
    if (repo) found.push({ project, repo });
  }
  return found;
}

/** Sent again from scratch: all of it (another account's, perhaps, to what it can see), or which tasks are up (another team's). */
export function forgetSent(all: boolean): void {
  lastSharing = null;
  if (all) for (const kept of [sentTasks, sentChats, sentMessages, goingSince, projectRows, wrong]) kept.clear();
}

/** This computer's shared tasks, grouped as its Kanban groups them (Kanban.tsx's kanbanTasks), in projects on GitHub. */
async function sharedTasks() {
  const [threads, { branches }, projects] = await Promise.all([store.threads(), store.layout(), gitHubProjects()]);
  return projects.flatMap(({ project, repo }) => {
    // A side chat is no task's, nor any of its chats (docs/design.md, A side chat); nor is a PR review's, or a reviewer agent's from before.
    const open = threads.filter((t) => t.projectId === project.id && !t.archivedAt && !isAside(t) && !isHiddenChat(t));
    const first = (worktree: string) => open.filter((t) => t.worktreePath === worktree).sort((a, b) => a.createdAt - b.createdAt).at(0);
    // A task's first chat: alone without a worktree (Unassigned), else the oldest in a worktree that isn't a branch; its
    // agents, its branches' first chats.
    // A task with no worktree's agents link to its own chat (taskId): theirs, not tasks of their own.
    const roots = open.filter((t) => t.visibility === "shared" && !t.taskId && (t.worktreePath === null || (!Object.hasOwn(branches, t.worktreePath) && first(t.worktreePath) === t)));
    return roots.map((root) => {
      const ofTask = Object.entries(branches).filter(([, task]) => task === root.worktreePath);
      const linked = open.filter((t) => t.taskId === root.id);
      return { root, project, repo, agents: [...ofTask.flatMap(([branch]) => first(branch) ?? []), ...linked].sort((a, b) => a.createdAt - b.createdAt) };
    });
  });
}

/** A message's parts as teammates read them: long ones cut; pictures and files stay here. */
function trimmed(parts: UIMessage["parts"]): object[] {
  return parts.map((part) => {
    if (part.type === "file") return { type: "text", text: `(${part.filename ?? "a file"})` };
    // Keep retrieved notes and drafts from earlier versions out of the searchable shared transcript.
    const tool = part.type === "dynamic-tool" ? part.toolName : part.type;
    if (/^(?:tool-)?(?:(?:add|update|read)_memory|(?:list|search)_memories)$/.test(tool)) {
      return { type: "text", text: `(${tool.replace(/^tool-/, "")})` };
    }
    const cut: Record<string, unknown> = { ...part };
    for (const [key, limit] of Object.entries(LIMITS)) {
      const value = cut[key];
      const json = typeof value === "string" ? value : JSON.stringify(value);
      if (value !== undefined && json.length > limit) cut[key] = `${json.slice(0, PART_CHARS)}…`;
    }
    return cut;
  });
}

/** A chat taken down here, its messages with it: shared again, it's all sent again. */
function forgetChat(id: string): void {
  sentMessages.delete(id);
  goingSince.delete(id);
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
    const rows = ok(await read(from, from + PAGE - 1));
    for (const row of rows) kept.set(row.id, "");
    if (rows.length < PAGE) break;
  }
  sent.set(id, kept);
  return kept;
}

/** Rows as they are here: those gone here taken down first (`remove`), so their places are free, then those changed. The ones gone. */
async function sync<R extends { id: string }>(kept: Map<string, string>, rows: R[], upsert: (rows: R[]) => Query, remove?: (ids: string[]) => Query): Promise<string[]> {
  const ids = new Set(rows.map((row) => row.id));
  const gone = remove ? [...kept.keys()].filter((id) => !ids.has(id)) : [];
  for (let i = 0; remove && i < gone.length; i += GONE_AT_ONCE) {
    const some = gone.slice(i, i + GONE_AT_ONCE);
    ok(await remove(some));
    for (const id of some) kept.delete(id);
  }
  const fresh = rows.filter((row) => kept.get(row.id) !== JSON.stringify(row));
  if (fresh.length > 0) ok(await upsert(fresh));
  for (const row of fresh) kept.set(row.id, JSON.stringify(row));
  return gone;
}

/** The team's project for the repository, made if it hasn't got one. */
export function projectRow({ client }: Session, team: string, repo: string, name: string): Promise<string> {
  const key = `${team}\n${repo}`;
  const known = projectRows.get(key);
  if (known) return known;
  const find = () => client.from("projects").select("id").eq("org_id", team).eq("repo", repo);
  const made = (async () => {
    const existing = ok(await find().maybeSingle());
    if (existing) return existing.id;
    const added = await client.from("projects").insert({ org_id: team, repo, name }).select("id").single();
    // Someone in the team added it meanwhile: theirs (members can add projects, not change them).
    return (added.error?.code === "23505" ? ok(await find().single()) : ok(added)).id;
  })();
  made.catch(() => projectRows.delete(key));
  projectRows.set(key, made);
  return made;
}

/** The team's project for the repository, if it has one: not made by looking. */
export async function existingProjectRow({ client }: Session, team: string, repo: string): Promise<string | undefined> {
  const known = projectRows.get(`${team}\n${repo}`);
  if (known) return known;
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
export async function sendShared(s: Session | null, deps: Deps): Promise<void> {
  if (sending || !s?.current) return;
  sending = true;
  await tried("", "couldn't share:", upload(s, deps));
  sending = false;
  if (checks) globalThis.shareRounds = (globalThis.shareRounds ?? 0) + 1;
}

/** `work` done; or what went wrong said, once: not again on every round (each 1.5 s) while it goes wrong the same way. */
async function tried(key: string, what: string, work: Promise<void>): Promise<void> {
  try {
    await work;
    wrong.delete(key);
  } catch (err) {
    if (wrong.get(key) !== why(err)) console.error(what, why(err));
    wrong.set(key, why(err));
  }
}

async function upload(s: Session, deps: Deps): Promise<void> {
  const tasks = await sharedTasks();
  const sharing = new Set(tasks.filter(({ root }) => s.teams.some((o) => o.id === (root.teamId ?? s.current))).map(({ root }) => root.id));
  // What's up is the server's to say (one may have stopped being shared while the app was closed): asked as the account
  // or team changes, then only when one here stops being shared.
  const ask = !lastSharing || [...lastSharing].some((id) => !sharing.has(id));
  lastSharing = !ask || (await takeDown(s, sharing)) ? sharing : null;
  const replying = new Set(deps.replying());
  for (const task of tasks) {
    if (sharing.has(task.root.id)) await tried(task.root.id, "couldn't share a task:", sendTask(s, task, { deps, replying }));
  }
}

/** Whether all went. */
async function takeDown({ client, me, device }: Session, sharing: Set<string>): Promise<boolean> {
  const own = client.from("tasks").select("id").eq("creator_id", me.id);
  const up = ok(await (device ? own.or(`device_id.eq.${device},device_id.is.null`) : own.is("device_id", null)));
  let all = true;
  for (const { id } of up.filter((row) => !sharing.has(row.id))) {
    try {
      ok(await client.from("tasks").delete().eq("id", id));
      sentTasks.delete(id);
      sentRanks.delete(id);
      for (const chat of sentChats.get(id)?.keys() ?? []) forgetChat(chat);
      sentChats.delete(id);
    } catch (err) {
      all = false;
      console.error("couldn't take down a task:", why(err));
    }
  }
  return all;
}

async function sendTask(s: Session, { root, agents, project, repo }: LocalTask, { deps, replying }: { deps: Deps; replying: ReadonlySet<string> }): Promise<void> {
  // Shared with the team picked when first shared, and with that one from then on.
  const team = root.teamId ?? s.current;
  if (!team) return;
  if (!root.teamId) await store.update(root.id, (t) => void (t.teamId = team));
  const status = root.worktreePath === null ? undefined : (await statusOf(deps, project.id))[root.worktreePath];
  const chats = [root, ...agents];
  const task = {
    id: root.id,
    project_id: await projectRow(s, team, repo, project.name),
    org_id: team,
    device_id: s.device,
    title: root.title,
    status: taskStatus(chats, { replying, requests: pendingRequests(), subagents: runningSubagents(), merge: status?.merge ?? "none" }),
    branch: branch(root),
    pr_number: status?.pr?.number ?? null,
    pr_url: status?.pr?.url ?? null,
    created_at: iso(root.createdAt),
    deleted_at: null,
  };
  const { client } = s;
  await sync(sentTasks, [task], (rows) => client.from("tasks").upsert(rows));
  await sendChats(client, chats, root, { deps, replying });
  // Only after the shared chat itself made it to the cloud. Neither sharing nor the task waits for extraction.
  if (team === s.current) void rememberCompletedTask(root, task.status, s.me.id);
  // Last, so nothing else waits on it.
  await sendRank(s, root);
}

async function sendChats(client: Cloud, chats: Thread[], root: Thread, { deps, replying }: { deps: Deps; replying: ReadonlySet<string> }) {
  const chatRows = chats.map((chat, i) => ({ id: chat.id, task_id: root.id, kind: i === 0 ? ("manager" as const) : ("agent" as const), ordinal: i, title: chat.title, branch: branch(chat) }));
  const keptChats = await keptOf(sentChats, root.id, (from, to) => client.from("task_chats").select("id").eq("task_id", root.id).order("id").range(from, to));
  const gone = await sync(keptChats, chatRows, (rows) => client.from("task_chats").upsert(rows), (ids) => client.from("task_chats").delete().in("id", ids));
  for (const id of gone) forgetChat(id);
  for (const chat of chats) {
    const kept = await keptOf(sentMessages, chat.id, (from, to) => client.from("messages").select("id").eq("chat_id", chat.id).order("id").range(from, to));
    await sync(kept, messageRows(chat, deps, replying), (rows) => client.from("messages").upsert(rows), (ids) => client.from("messages").delete().in("id", ids));
  }
}

/** A task's rank, as it was dragged here: the cloud's to say from then on, once the team drags it (cloud.ts ownRank). */
async function sendRank({ client }: Session, { id, rank }: Thread): Promise<void> {
  if (!rank || sentRanks.get(id) === rank) return;
  ok(await client.rpc("set_task_ranks", { ranks: [{ id, rank }] }));
  sentRanks.set(id, rank);
}

function messageRows(chat: Thread, deps: Deps, replying: ReadonlySet<string>) {
  const rows = chat.messages.map((m, seq) => ({ id: m.id, chat_id: chat.id, seq, role: m.role, parts: trimmed(m.parts ?? [{ type: "text", text: m.text }]), done: true, created_at: iso(m.createdAt) }));
  const going = replying.has(chat.id) ? deps.liveReply(chat.id) : null;
  if (!going || rows.some((r) => r.id === going.id)) {
    goingSince.delete(chat.id);
    return rows;
  }
  const since = goingSince.get(chat.id);
  const at = since?.id === going.id ? since.at : Date.now();
  goingSince.set(chat.id, { id: going.id, at });
  return [...rows, { id: going.id, chat_id: chat.id, seq: rows.length, role: "assistant", parts: trimmed(going.parts), done: false, created_at: iso(at) }];
}
