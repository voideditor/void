import { boardGroupName, boardGroupOf, type TaskStatus } from "../shared/kanban";
import { syncedChatMode } from "../shared/newChat";
import { fromApp, userCall } from "../shared/spec";
import { trimmed } from "./sharedTranscript";
import type { ChatMode, Message, ThreadInfo } from "../shared/types";
import { ok, type Cloud } from "./account";
import { cloudSession } from "./cloud";
import type { Session } from "./cloudSync";
import { store } from "./data";
import { linesOf, textOf } from "./transcript";

// The team's shared tasks' chats, as an agent reads them (agent/history.ts's tools, with this computer's own): listed,
// searched, read. Read as the person signed in, so row level security keeps it to their own teams' tasks, and to what's
// shared at all (a task in Just me, or in a project not on GitHub, never leaves its computer). By default only the team this
// chat's task is shared with, so another team's words don't end up in it.

/** This chat's task's team (the one it's shared with; not shared yet, the team picked), or every team the person's in. */
export type Teams = "current" | "all";

/** What a chat is in its task: the task's own (its first chat, its Main agent's), an agent's, a side chat, a background agent's. */
export type ChatKind = "task" | "agent" | "side" | "background";

/** What the chat tools narrow to, each left out for all: whose, which teams, project, branch, status, kind, title, when. */
export interface ChatFilters {
  who?: string | undefined;
  teams?: Teams | undefined;
  project?: string | undefined;
  branch?: string | undefined;
  status?: TaskStatus[] | undefined;
  kind?: ChatKind[] | undefined;
  title?: string | undefined;
  since?: string | undefined;
  until?: string | undefined;
  include_archived?: boolean | undefined;
}

/** A chat as the tools list it and find it, here or the team's: `at`, when it was last active, to sort by (not shown). */
export interface ChatEntry {
  id: string;
  title: string;
  /** Its task's title, for a chat that isn't the task's own. */
  task?: string;
  kind: ChatKind;
  /** Who made its task: you, or a teammate by name. */
  by: string;
  on: "this computer" | "another computer";
  team?: string;
  project: string;
  branch?: string;
  status?: TaskStatus;
  /** Its task's group on its project's board (In progress, Done, Canceled, Recurring), as the board has it. */
  board?: string;
  pullRequest?: string;
  active: string;
  /** A task's own chat: what it was asked (its first message), cut short. */
  asked?: string;
  archived?: true;
  at: number;
}

/** The teams read (their names, by id), their people and projects (their repositories and names), by id. */
interface Scope {
  s: Session;
  teams: Map<string, string>;
  people: Map<string, { name: string; login: string | null }>;
  projects: Map<string, { repo: string; name: string }>;
}

interface TaskRow {
  id: string;
  org_id: string;
  project_id: string;
  creator_id: string;
  title: string;
  status: TaskStatus;
  branch: string | null;
  pr_url: string | null;
  updated_at: string;
}

/** Tasks read at most (more when chats' titles are matched here); messages searched at most; what a task was asked, cut to. */
const TASKS = 100;
const MOST_TASKS = 300;
const SEARCHED = 200;
const ASKED = 400;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const TASK = "id, org_id, project_id, creator_id, title, status, branch, pr_number, pr_url, created_at, updated_at";
/** The cloud's ids (its tasks' and chats', the app's own chats' ids): anything else is no chat of the team's. */
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const KINDS = { manager: "task", agent: "agent" } as const satisfies Record<string, ChatKind>;
const CLOUD_KINDS = ["manager", "agent"] as const;
type DisplayRow = { role: string; is_app: boolean; parts: unknown; sender_id: string | null; via_chat?: boolean };
function partsOf(row: DisplayRow, mode: ChatMode | null) {
  if (row.is_app) return [];
  const parts = trimmed(row.parts, row.role, mode ?? "chat");
  if (row.role === "user" && !row.sender_id && !row.via_chat && fromApp(userCall(textOf(parts)))) return [];
  return parts;
}
const NO_CHAT = "No chat here or in your teams has that id: list_chats and search_chats give them.";

/** How long ago, as a person says it ("5 minutes ago", "3 days ago"); a month or more, the date. */
export function ago(at: number): string {
  const ms = Date.now() - at;
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (ms < MINUTE) return "just now";
  if (ms < HOUR) return say(Math.floor(ms / MINUTE), "minute");
  if (ms < DAY) return say(Math.floor(ms / HOUR), "hour");
  return ms < MONTH ? say(Math.floor(ms / DAY), "day") : new Date(at).toISOString().slice(0, 10);
}

/** A date or a time (2026-12-01, 2026-12-01T09:00), or days back (7d): when it is. */
export function timeOf(when: string): number {
  const days = /^(\d+)\s*d(?:ays?)?$/i.exec(when.trim());
  const at = days ? Date.now() - Number(days[1]) * DAY : Date.parse(when);
  if (Number.isNaN(at)) throw new Error(`"${when}" isn't a date (2026-12-01) or a number of days (7d).`);
  return at;
}
const iso = (when: string) => new Date(timeOf(when)).toISOString();

/** This chat's task's first chat: its task's team is the current one's. */
async function rootOf(threadId: string): Promise<ThreadInfo | null> {
  const [threads, { branches }] = await Promise.all([store.threads(), store.layout()]);
  const thread = threads.find((t) => t.id === threadId);
  const worktree = thread?.worktreePath;
  if (!worktree) return thread ?? null;
  const task = Object.hasOwn(branches, worktree) ? branches[worktree] : worktree;
  return threads.filter((t) => t.worktreePath === task && !t.archivedAt).sort((a, b) => a.createdAt - b.createdAt).at(0) ?? thread;
}

/** Signed in to a team: the teams to read (`teams`), their people and projects. Null when not signed in to one. */
async function scopeOf(threadId: string, teams: Teams): Promise<Scope | null> {
  const s = cloudSession();
  if (!s?.current) return null;
  const root = await rootOf(threadId);
  const current = s.teams.find((t) => t.id === root?.teamId)?.id ?? s.current;
  const read = s.teams.filter((t) => teams === "all" || t.id === current);
  const ids = read.map((t) => t.id);
  const [members, projects] = await Promise.all([
    Promise.all(ids.map(async (org) => ok(await s.client.rpc("org_members_of", { org })))),
    s.client.from("projects").select("id, repo, name").in("org_id", ids),
  ]);
  return {
    s,
    teams: new Map(read.map((t) => [t.id, t.name])),
    people: new Map(members.flat().map((m) => [m.user_id, { name: m.display_name || "Someone", login: m.github_login }])),
    projects: new Map(ok(projects).map((p) => [p.id, { repo: p.repo.replace(/^github\.com\//, ""), name: p.name }])),
  };
}

const byOf = ({ s, people }: Scope, creator: string) => (creator === s.me.id ? "you" : (people.get(creator)?.name ?? "Someone"));

/** The people `who` names: "me" or "you", the user; "others", everyone but them (`not`); by name, first name or GitHub login. */
function peopleNamed(scope: Scope, who: string): { ids: string[]; not?: true } {
  const q = who.trim().toLowerCase().replace(/^@/, "");
  if (q === "you" || q === "me") return { ids: [scope.s.me.id] };
  if (q === "others") return { ids: [scope.s.me.id], not: true };
  const people = [...scope.people];
  const named = (whole: boolean) =>
    people.filter(([, p]) => [p.name, p.name.split(" ")[0] ?? "", p.login ?? ""].some((n) => (whole ? n.toLowerCase() === q : n.toLowerCase().includes(q)))).map(([id]) => id);
  const found = named(true).length > 0 ? named(true) : named(false);
  if (found.length === 0) throw new Error(`No one in the team goes by "${who}". Its people: ${[...new Set(people.map(([, p]) => p.name))].join(", ")}.`);
  return { ids: found };
}

/** Whether `who` takes in the user's own chats (this computer's): everyone's, theirs, or a name that's theirs. */
export async function whoTakesMe(threadId: string, who: string | undefined): Promise<boolean> {
  if (who === undefined) return true;
  const q = who.trim().toLowerCase();
  if (q === "me" || q === "you") return true;
  if (q === "others") return false;
  const scope = await scopeOf(threadId, "all");
  if (!scope) throw new Error("The user isn't signed in to a team on Void, so only their own chats here can be read: leave out who, or say me.");
  const named = peopleNamed(scope, who);
  return !named.not && named.ids.includes(scope.s.me.id);
}

/** The projects `project` names: a repository (github.com/owner/name, owner/name or its name), or a project's name. */
function projectsNamed(scope: Scope, project: string): string[] {
  const q = project.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^github\.com\//, "").replace(/(?:\.git)?\/*$/, "");
  return [...scope.projects].filter(([, p]) => p.repo === q || p.repo.endsWith(`/${q}`) || p.name.toLowerCase() === q).map(([id]) => id);
}

/** What a query of tasks can be narrowed with. */
type Narrowable<Q> = {
  in: (column: string, values: readonly string[]) => Q;
  neq: (column: string, value: string) => Q;
  ilike: (column: string, pattern: string) => Q;
  gte: (column: string, value: string) => Q;
  lte: (column: string, value: string) => Q;
};

/** A query of tasks (`at`: the path to their columns, "" or "task_chats.tasks."), narrowed by the filters that are a task's; `when`, the column that's when. */
function narrowed<Q extends Narrowable<Q>>(query: Q, scope: Scope, filters: ChatFilters, { at, when }: { at: string; when: string }): Q {
  let q = query;
  if (filters.who) {
    const named = peopleNamed(scope, filters.who);
    q = named.not ? q.neq(`${at}creator_id`, scope.s.me.id) : q.in(`${at}creator_id`, named.ids);
  }
  if (filters.project) q = q.in(`${at}project_id`, projectsNamed(scope, filters.project));
  if (filters.status?.length) q = q.in(`${at}status`, filters.status);
  if (filters.branch) q = q.ilike(`${at}branch`, `%${filters.branch.trim()}%`);
  if (filters.since) q = q.gte(when, iso(filters.since));
  if (filters.until) q = q.lte(when, iso(filters.until));
  return q;
}

/** A task's chat as the tools list it: what it is in its task, whose, where, its task's status and branch. */
function entryOf(scope: Scope, task: TaskRow, chat: { id: string; kind: keyof typeof KINDS; title: string }, asked?: string): ChatEntry {
  const kind = KINDS[chat.kind];
  const at = Date.parse(task.updated_at);
  const project = scope.projects.get(task.project_id);
  return {
    id: chat.id,
    title: chat.title || task.title || "Untitled",
    ...(kind !== "task" && { task: task.title || "Untitled" }),
    kind,
    by: byOf(scope, task.creator_id),
    on: "another computer",
    ...(scope.teams.size > 1 && { team: scope.teams.get(task.org_id) ?? "" }),
    project: project?.repo ?? project?.name ?? "",
    ...(task.branch && { branch: task.branch }),
    status: task.status,
    // A teammate's, by its status, as the board puts their rows.
    board: boardGroupName(boardGroupOf(task.status)),
    ...(task.pr_url && { pullRequest: task.pr_url }),
    active: ago(at),
    ...(kind === "task" && asked && { asked }),
    at,
  };
}

const kindsOf = (filters: ChatFilters) => CLOUD_KINDS.filter((cloud) => !filters.kind?.length || filters.kind.includes(KINDS[cloud]));
const titled = (filters: ChatFilters, ...titles: string[]) => !filters.title || titles.some((t) => t.toLowerCase().includes(filters.title?.trim().toLowerCase() ?? ""));

/**
 * The team's chats the filters leave (their tasks most recently active first; a task's own chat, then its agents'), but
 * those this computer has (`here`): null when the user's in no team. A task's own, with what it was asked.
 */
export async function teamChats(threadId: string, filters: ChatFilters, here: ReadonlySet<string>): Promise<{ teams: string[]; chats: ChatEntry[] } | null> {
  const scope = await scopeOf(threadId, filters.teams ?? "current");
  if (!scope) return null;
  const teams = [...scope.teams.values()];
  const kinds = kindsOf(filters);
  if (kinds.length === 0) return { teams, chats: [] };
  const { client } = scope.s;
  const tasks = narrowed(client.from("tasks").select(TASK).in("org_id", [...scope.teams.keys()]).is("deleted_at", null), scope, filters, { at: "", when: "updated_at" });
  const rows: TaskRow[] = ok(await tasks.order("updated_at", { ascending: false }).limit(filters.title ? MOST_TASKS : TASKS));
  if (rows.length === 0) return { teams, chats: [] };
  const chats = ok(await client.from("task_chats").select("id, task_id, kind, ordinal, title, mode").in("task_id", rows.map((r) => r.id)).in("kind", kinds).order("ordinal"));
  const firsts = chats.filter((c) => c.kind === "manager").map((c) => c.id);
  const opening = firsts.length === 0 ? [] : ok(await client.from("messages").select("*").in("chat_id", firsts).eq("seq", 0));
  const asked = new Map(opening.map((m) => {
    const mode = chats.find((c) => c.id === m.chat_id)?.mode ?? syncedChatMode(Array.isArray(m.parts) ? m.parts[0] : null);
    const text = m.role === "user" ? textOf(partsOf(m, mode ?? null)) : "";
    return [m.chat_id, cut(mode === "chat" ? text : text.replace(/^\[text \d+\] /, ""), ASKED)];
  }));
  const entries = rows.flatMap((task) =>
    chats.filter((c) => c.task_id === task.id && !here.has(c.id) && titled(filters, c.title, task.title)).map((c) => entryOf(scope, task, c, asked.get(c.id))),
  );
  return { teams, chats: entries };
}

/** About 240 characters of `text` around the first of `words` found in it (else its start). */
export function snippet(text: string, words: string): string {
  const lower = text.toLowerCase();
  const terms = words.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  // A word's stem, roughly, as the search matched it: "toggles" finds "toggle".
  const found = terms.map((t) => lower.indexOf(t.slice(0, Math.max(3, t.length - 2)))).filter((i) => i >= 0);
  const start = found.length > 0 ? Math.max(0, Math.min(...found) - 80) : 0;
  const around = text.slice(start, start + 240).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${around}${start + 240 < text.length ? "…" : ""}`;
}

/** Before task_chats.mode, the first part named the mode. Look up only
 * untagged manager chats, in one query even for many search results. */
async function legacyModes(client: Cloud, ids: string[]) {
  const modes = new Map<string, ChatMode>();
  if (!ids.length) return modes;
  const heads = ok(await client.from("messages").select("chat_id, parts").in("chat_id", [...new Set(ids)]).eq("seq", 0));
  for (const row of heads) {
    const mode = syncedChatMode(Array.isArray(row.parts) ? row.parts[0] : null);
    if (mode) modes.set(row.chat_id, mode);
  }
  return modes;
}

async function modeOfChat(client: Cloud, chat: { mode: ChatMode | null; id: string; kind: string }) {
  if (chat.kind !== "manager") return "chat";
  return chat.mode ?? (await legacyModes(client, [chat.id])).get(chat.id) ?? null;
}

/** A message from the cloud, as the app has one: its words are its text parts. */
function messageOf(row: DisplayRow & { id: string; created_at: string }, mode: ChatMode | null): Message | null {
  const parts = partsOf(row, mode);
  const text = textOf(parts);
  if (!text.trim()) return null;
  return {
    id: row.id, role: row.role === "user" ? "user" : "assistant", text, parts, createdAt: Date.parse(row.created_at),
    ...(row.role === "user" && row.via_chat && { viaChat: true }),
  };
}

/** Each human turn can be from a different teammate. The task's creator does not identify a legacy message's author. */
function userOf(scope: Scope, row: { sender_id: string | null; is_app: boolean }): string {
  if (row.is_app) return "Void";
  if (!row.sender_id) return "Unknown sender";
  return row.sender_id === scope.s.me.id ? "User" : byOf(scope, row.sender_id).replace(/\s+/g, " ");
}

/**
 * The team's chats with every word of `words` in a message (as a web search takes them), newest first, one hit a chat (its
 * newest such message, `through`), the words around them; those this computer has (`here`) left out. Null: in no team.
 */
export async function teamHits(threadId: string, words: string, filters: ChatFilters, here: ReadonlySet<string>) {
  const scope = await scopeOf(threadId, filters.teams ?? "current");
  if (!scope) return null;
  const kinds = kindsOf(filters);
  if (kinds.length === 0) return [];
  const query = scope.s.client
    .from("messages")
    .select(`*, task_chats!inner(task_id, kind, title, mode, tasks!inner(${TASK}))`)
    .textSearch("parts", words, { type: "websearch", config: "english" })
    .in("task_chats.tasks.org_id", [...scope.teams.keys()])
    .is("task_chats.tasks.deleted_at", null)
    .in("task_chats.kind", kinds);
  const rows = ok(await narrowed(query, scope, filters, { at: "task_chats.tasks.", when: "created_at" }).order("created_at", { ascending: false }).limit(SEARCHED));
  const legacy = await legacyModes(scope.s.client, rows.filter((r) => !r.task_chats.mode && r.task_chats.kind === "manager").map((r) => r.chat_id));
  const terms = words.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = new Map<string, ChatEntry & { through: string; snippet: string; text: string }>();
  for (const row of rows) {
    const chat = row.task_chats;
    if (hits.has(row.chat_id) || here.has(row.chat_id) || !titled(filters, chat.title, chat.tasks.title)) continue;
    const message = messageOf(row, chat.mode ?? legacy.get(row.chat_id) ?? null);
    // Older rows were indexed with private tool results. A match on hidden
    // fields alone must not reveal which chat contains those words.
    if (!message || !terms.every((term) => message.text.toLowerCase().includes(term))) continue;
    const text = linesOf(message, { user: userOf(scope, row) }).join("\n");
    const entry = entryOf(scope, chat.tasks, { id: row.chat_id, kind: chat.kind, title: chat.title });
    hits.set(row.chat_id, { ...entry, at: Date.parse(row.created_at), through: row.id, snippet: snippet(text, words), text });
  }
  return [...hits.values()];
}

/** Resolve a message link as the current viewer. Never copy the source title into the receiving transcript. */
export async function sharedChat(id: string, { teamId, userId }: { teamId: string; userId: string }) {
  const s = cloudSession();
  if (!s || s.me.id !== userId || s.current !== teamId || !UUID.test(id)) return null;
  const chat = ok(await s.client.from("task_chats")
    .select("task_id, title, tasks!inner(org_id, creator_id, device_id, title, projects!inner(removed_at))")
    .eq("id", id).eq("tasks.org_id", teamId).is("tasks.deleted_at", null).is("tasks.projects.removed_at", null).maybeSingle());
  if (!chat || s !== cloudSession() || s.current !== teamId) return null;
  const local = chat.tasks.creator_id === userId && !!s.device && chat.tasks.device_id === s.device;
  return { taskId: chat.task_id, title: chat.title || chat.tasks.title || "Untitled", local };
}

/** Resolve a send from the live, readable chat, never from a cached board row or a displayed name. The server
 * checks these same IDs and both memberships while inserting, in case anything changed during approval. */
export async function teamRecipient(s: Session, id: string) {
  if (!UUID.test(id)) throw new Error(NO_CHAT);
  const chat = ok(await s.client.from("task_chats")
    .select("id, title, conversation_id, tasks!inner(org_id, creator_id, device_id, title, status, projects!inner(removed_at))")
    .eq("id", id).is("tasks.deleted_at", null).is("tasks.projects.removed_at", null).maybeSingle());
  if (!chat) throw new Error(NO_CHAT);
  const task = chat.tasks;
  if (!task.device_id || task.device_id === s.device || task.status === "unassigned") throw new Error("This chat can’t receive remote messages.");
  const members = ok(await s.client.rpc("org_members_of", { org: task.org_id }));
  const owner = members.find((m) => m.user_id === task.creator_id);
  if (!owner || !members.some((m) => m.user_id === s.me.id)) throw new Error(NO_CHAT);
  return {
    id: chat.id, teamId: task.org_id, title: chat.title || task.title || "Untitled", by: owner.display_name || owner.github_login || "Teammate",
    route: { expected_owner: owner.user_id, expected_device: task.device_id, expected_conversation: chat.conversation_id ?? chat.id },
  };
}

/**
 * One of the team's chats, by its id: its newest `limit` messages, before `before` (else through `through`, the one a
 * search found), oldest of them first, with only their visible words; a reply still being written, so marked.
 * With more before them, `earlier`, the first of them, to page back from.
 */
export async function readTeamChat(threadId: string, chatId: string, { limit, before, through }: { limit: number; before?: string | undefined; through?: string | undefined }) {
  const scope = UUID.test(chatId) ? await scopeOf(threadId, "all") : null;
  if (!scope) throw new Error(NO_CHAT);
  const { client } = scope.s;
  const chat = ok(await client.from("task_chats").select("id, task_id, kind, title, mode").eq("id", chatId).maybeSingle());
  const task: TaskRow | null = chat && ok(await client.from("tasks").select(TASK).eq("id", chat.task_id).is("deleted_at", null).maybeSingle());
  if (!chat || !task) throw new Error(NO_CHAT);
  const mode = await modeOfChat(client, chat);
  const cursor = before ?? through;
  let messages = client.from("messages").select("*").eq("chat_id", chatId);
  if (cursor !== undefined) {
    const at = ok(await client.from("messages").select("seq").eq("chat_id", chatId).eq("id", cursor).maybeSingle());
    if (!at) throw new Error(`That chat has no message ${cursor}: pass the earlier read_chat gave, or a hit's through from search_chats.`);
    messages = before === undefined ? messages.lte("seq", at.seq) : messages.lt("seq", at.seq);
  }
  const rows: { id: string; words: string }[] = [];
  const ordered = messages.order("seq", { ascending: false });
  // Older hosts stored hidden rows. Continue past them so a page never appears empty mid-chat.
  const size = Math.min(1000, Math.max(20, limit + 1));
  for (let start = 0; rows.length <= limit; start += size) {
    const page = ok(await ordered.range(start, start + size - 1));
    for (const row of page) {
      const m = messageOf(row, mode);
      if (m) rows.push({ id: m.id, words: linesOf(m, { user: userOf(scope, row), going: !row.done }).join("\n") });
    }
    if (page.length < size) break;
  }
  const { at: _, ...entry } = entryOf(scope, task, { id: chat.id, kind: chat.kind, title: chat.title });
  return { ...entry, ...transcriptPage(rows, limit) };
}

function transcriptPage(rows: { id: string; words: string }[], limit: number) {
  const shown = rows.slice(0, limit).reverse();
  const transcript = shown.map((row) => row.words).join("\n\n");
  const earlier = rows.length > limit ? shown[0]?.id : undefined;
  return { transcript, ...(earlier && { earlier }) };
}
