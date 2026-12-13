import type { TaskStatus } from "../shared/kanban";
import type { Thread } from "../shared/types";
import { ok } from "./account";
import { cloudSession } from "./cloud";
import type { Session } from "./cloudSync";
import { store } from "./data";
import { clip } from "./tasks";

// What a chat's AI reads of the team's shared tasks (agent/team.ts's tools), each a conversation: its first chat and its
// agents'. Read as the person signed in, so row level security keeps it to their own teams' tasks, and to what's shared at
// all (a task in Just me, or in a project not on GitHub, never leaves its computer). By default only the team this chat's
// task is shared with, so another team's words don't end up in it; and never the chat's own task.

/** This chat's task's team (the one it's shared with; not shared yet, the team picked), or every team the person's in. */
export type Teams = "current" | "all";

export interface Filters {
  teams: Teams;
  teammate?: string | undefined;
  repo?: string | undefined;
  status?: TaskStatus[] | undefined;
  since?: string | undefined;
}

/** The teams read (their names, by id), their people and projects' repositories, by id, and this chat's own task (left out). */
interface Scope {
  s: Session;
  teams: Map<string, string>;
  people: Map<string, { name: string; login: string | null }>;
  repos: Map<string, string>;
  own: string | null;
}

type Part = { type: string } & Record<string, unknown>;

/** Tasks listed at most; search hits, and a task's at most; what a task was asked, and its chats read, cut to these. */
const MOST = 50;
const HITS = 20;
const HITS_A_TASK = 3;
const ASKED = 400;
const READ = 40_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const TASK = "id, org_id, project_id, creator_id, title, status, branch, pr_number, pr_url, created_at, updated_at";

/** The cloud's ids (its tasks' and chats', the app's own chats' ids): anything else is no task of the team's. */
const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

const isPart = (p: unknown): p is Part => typeof p === "object" && p !== null && "type" in p && typeof p.type === "string";
const json = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value ?? {}));
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** A message's words: its text (a chat's numbering, "[text 1]", left out), and each tool call's name and what it was given, cut short. */
function wordsOf(parts: unknown): string {
  return (Array.isArray(parts) ? parts : [])
    .filter(isPart)
    .flatMap((part) => {
      if (part.type === "text") return typeof part.text === "string" ? [part.text.replace(/^\[text \d+\] /, "")] : [];
      const tool = part.type === "dynamic-tool" ? json(part.toolName) : /^tool-(.+)$/.exec(part.type)?.[1];
      return tool ? [`[${tool} ${cut(json(part.input).replace(/\s+/g, " "), 160)}]`] : [];
    })
    .join("\n");
}

/** How long ago, as a person says it ("5 minutes ago", "3 days ago"); a month or more, the date. */
function ago(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;
  if (ms < MINUTE) return "just now";
  if (ms < HOUR) return say(Math.floor(ms / MINUTE), "minute");
  if (ms < DAY) return say(Math.floor(ms / HOUR), "hour");
  return ms < MONTH ? say(Math.floor(ms / DAY), "day") : iso.slice(0, 10);
}

/** A date or a time (2026-12-01, 2026-12-01T09:00), or days back (7d), as the database compares it. */
function sinceOf(since: string): string {
  const days = /^(\d+)\s*d(?:ays?)?$/i.exec(since.trim());
  const at = days ? Date.now() - Number(days[1]) * DAY : Date.parse(since);
  if (Number.isNaN(at)) throw new Error(`"${since}" isn't a date (2026-12-01) or a number of days (7d).`);
  return new Date(at).toISOString();
}

/** This chat's task's first chat, whose id is the task's in the cloud (cloudSync.ts): the chat itself, but for a task's agents. */
async function rootOf(threadId: string): Promise<Thread | null> {
  const [threads, { branches }] = await Promise.all([store.threads(), store.layout()]);
  const thread = threads.find((t) => t.id === threadId);
  const worktree = thread?.worktreePath;
  if (!worktree) return thread ?? null;
  const task = Object.hasOwn(branches, worktree) ? branches[worktree] : worktree;
  return threads.filter((t) => t.worktreePath === task && !t.archivedAt).sort((a, b) => a.createdAt - b.createdAt).at(0) ?? thread;
}

async function scopeOf(threadId: string, teams: Teams): Promise<Scope> {
  const s = cloudSession();
  if (!s?.current) throw new Error("The user isn't signed in to a team on Void right now.");
  const root = await rootOf(threadId);
  const current = s.teams.find((t) => t.id === root?.teamId)?.id ?? s.current;
  const read = s.teams.filter((t) => teams === "all" || t.id === current);
  const ids = read.map((t) => t.id);
  const [members, projects] = await Promise.all([
    Promise.all(ids.map(async (org) => ok(await s.client.rpc("org_members_of", { org })))),
    s.client.from("projects").select("id, repo").in("org_id", ids),
  ]);
  return {
    s,
    teams: new Map(read.map((t) => [t.id, t.name])),
    people: new Map(members.flat().map((m) => [m.user_id, { name: m.display_name || "Someone", login: m.github_login }])),
    repos: new Map(ok(projects).map((p) => [p.id, p.repo])),
    own: root?.id ?? null,
  };
}

const byOf = ({ s, people }: Scope, creator: string) => (creator === s.me.id ? "you" : (people.get(creator)?.name ?? "Someone"));
/** Who wrote a task's messages that aren't its agent's: whoever made it, by name; the user's own, the user. */
const makerOf = (scope: Scope, creator: string) => (creator === scope.s.me.id ? "The user" : byOf(scope, creator));

/** The people `who` names: by name, first name or GitHub login, else by part of their name; "you" or "me", the user. */
function peopleNamed(scope: Scope, who: string): string[] {
  const q = who.trim().toLowerCase().replace(/^@/, "");
  if (q === "you" || q === "me") return [scope.s.me.id];
  const people = [...scope.people];
  const named = (whole: boolean) =>
    people.filter(([, p]) => [p.name, p.name.split(" ")[0] ?? "", p.login ?? ""].some((n) => (whole ? n.toLowerCase() === q : n.toLowerCase().includes(q)))).map(([id]) => id);
  const found = named(true).length > 0 ? named(true) : named(false);
  if (found.length === 0) throw new Error(`No one in the team goes by "${who}". Its people: ${[...new Set(people.map(([, p]) => p.name))].join(", ")}.`);
  return found;
}

/** The projects `repo` names: github.com/owner/name, owner/name, or a repository's name. */
function projectsNamed(scope: Scope, repo: string): string[] {
  const q = repo.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/(?:\.git)?\/*$/, "");
  const found = [...scope.repos].filter(([, r]) => r === q || r.endsWith(`/${q}`)).map(([id]) => id);
  if (found.length === 0) throw new Error(`The team has no tasks in "${repo}". Its repositories: ${[...new Set(scope.repos.values())].join(", ") || "none yet"}.`);
  return found;
}

/** Each task's chats, its first chat first; and what each task was asked (its first chat's first message). */
async function chatsOf({ s }: Scope, tasks: string[]) {
  if (tasks.length === 0) return { chats: [], asked: new Map<string, string>() };
  const chats = ok(await s.client.from("task_chats").select("id, task_id, kind, ordinal, title").in("task_id", tasks).order("ordinal"));
  const firsts = new Map(chats.filter((c) => c.kind === "manager").map((c) => [c.id, c.task_id]));
  const opening = firsts.size === 0 ? [] : ok(await s.client.from("messages").select("chat_id, parts").in("chat_id", [...firsts.keys()]).eq("seq", 0));
  return { chats, asked: new Map(opening.map((m) => [firsts.get(m.chat_id) ?? "", cut(wordsOf(m.parts), ASKED)])) };
}

/** The team's shared tasks, most recently active first. */
export async function listTeamTasks(threadId: string, filters: Filters) {
  const scope = await scopeOf(threadId, filters.teams);
  let query = scope.s.client.from("tasks").select(TASK).in("org_id", [...scope.teams.keys()]).is("deleted_at", null);
  if (scope.own && UUID.test(scope.own)) query = query.neq("id", scope.own);
  if (filters.teammate) query = query.in("creator_id", peopleNamed(scope, filters.teammate));
  if (filters.repo) query = query.in("project_id", projectsNamed(scope, filters.repo));
  if (filters.status?.length) query = query.in("status", filters.status);
  if (filters.since) query = query.gte("updated_at", sinceOf(filters.since));
  const rows = ok(await query.order("updated_at", { ascending: false }).limit(MOST + 1));
  const { chats, asked } = await chatsOf(scope, rows.map((r) => r.id));
  // This chat's own task: by its first chat's id, or (shared from elsewhere) by one of its chats.
  const own = new Set([scope.own, ...chats.filter((c) => c.id === threadId).map((c) => c.task_id)]);
  const shown = rows.filter((row) => !own.has(row.id));
  const tasks = shown.slice(0, MOST).map((row) => {
    const agents = chats.filter((c) => c.task_id === row.id && c.kind === "agent").map((c) => c.title);
    return {
      id: row.id,
      title: row.title || "Untitled",
      by: byOf(scope, row.creator_id),
      ...(scope.teams.size > 1 && { team: scope.teams.get(row.org_id) }),
      repo: scope.repos.get(row.project_id) ?? "",
      status: row.status,
      ...(row.branch && { branch: row.branch }),
      ...(row.pr_url && { pullRequest: row.pr_url }),
      active: ago(row.updated_at),
      made: ago(row.created_at),
      asked: asked.get(row.id) ?? "",
      ...(agents.length > 0 && { agents }),
    };
  });
  const more = shown.length > MOST ? { more: "There are more: narrow it with teammate, repo, status or since." } : {};
  return { teams: [...scope.teams.values()], count: tasks.length, tasks, ...more };
}

/** Where the words are in a message's words: about 240 characters around the first of them found (else its start). */
function snippet(text: string, words: string): string {
  const lower = text.toLowerCase();
  const terms = words.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  // A word's stem, roughly, as the search matched it: "toggles" finds "toggle".
  const found = terms.map((t) => lower.indexOf(t.slice(0, Math.max(3, t.length - 2)))).filter((i) => i >= 0);
  const start = found.length > 0 ? Math.max(0, Math.min(...found) - 80) : 0;
  const around = text.slice(start, start + 240).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${around}${start + 240 < text.length ? "…" : ""}`;
}

/**
 * The search: its words, as a web search takes them ("a phrase", or, -not), in the messages of the tasks the filters leave;
 * this chat's own left out there, so its own words (likely the same) never crowd out the team's.
 */
function searchQuery(scope: Scope, words: string, filters: Filters, threadId: string) {
  let query = scope.s.client
    .from("messages")
    .select("chat_id, role, parts, created_at, task_chats!inner(task_id, kind, ordinal, title, tasks!inner(org_id, creator_id, project_id, title, status))")
    .textSearch("parts", words, { type: "websearch", config: "english" })
    .in("task_chats.tasks.org_id", [...scope.teams.keys()])
    .is("task_chats.tasks.deleted_at", null);
  if (UUID.test(threadId)) query = query.neq("chat_id", threadId);
  if (scope.own && UUID.test(scope.own)) query = query.neq("task_chats.task_id", scope.own);
  if (filters.teammate) query = query.in("task_chats.tasks.creator_id", peopleNamed(scope, filters.teammate));
  if (filters.repo) query = query.in("task_chats.tasks.project_id", projectsNamed(scope, filters.repo));
  if (filters.status?.length) query = query.in("task_chats.tasks.status", filters.status);
  if (filters.since) query = query.gte("created_at", sinceOf(filters.since));
  return query.order("created_at", { ascending: false }).limit(HITS);
}

type Found = NonNullable<Awaited<ReturnType<typeof searchQuery>>["data"]>[number];

const chatName = (chat: { kind: "manager" | "agent"; ordinal: number; title: string }) => (chat.kind === "manager" ? "its first chat" : `Agent ${chat.ordinal}: ${chat.title}`);

/** A task a search found, as it's said with the messages found in it. */
function taskFound(scope: Scope, { task_chats: { task_id, tasks: task } }: Found) {
  const team = scope.teams.size > 1 ? { team: scope.teams.get(task.org_id) } : {};
  const hits: object[] = [];
  return { id: task_id, title: task.title || "Untitled", by: byOf(scope, task.creator_id), ...team, repo: scope.repos.get(task.project_id) ?? "", status: task.status, hits };
}

/** The messages in the team's shared tasks with `words` in them, newest first, by task. */
export async function searchTeamChats(threadId: string, words: string, filters: Filters) {
  const scope = await scopeOf(threadId, filters.teams);
  const rows = ok(await searchQuery(scope, words, filters, threadId));
  const tasks = new Map<string, ReturnType<typeof taskFound>>();
  for (const row of rows) {
    const found = tasks.get(row.task_chats.task_id) ?? taskFound(scope, row);
    tasks.set(found.id, found);
    const from = row.role === "user" ? makerOf(scope, row.task_chats.tasks.creator_id) : "its agent";
    if (found.hits.length < HITS_A_TASK) found.hits.push({ chat: row.chat_id, in: chatName(row.task_chats), from, when: ago(row.created_at), text: snippet(wordsOf(row.parts), words) });
  }
  return { teams: [...scope.teams.values()], count: tasks.size, tasks: [...tasks.values()] };
}

/** A shared task's chats (one of them, with `chat`), its first chat first: each message, its words and tool calls. */
export async function readTeamChat(threadId: string, taskId: string, chatId?: string) {
  const scope = await scopeOf(threadId, "all");
  const { client } = scope.s;
  const task = UUID.test(taskId) ? ok(await client.from("tasks").select(TASK).eq("id", taskId).is("deleted_at", null).maybeSingle()) : null;
  if (!task) throw new Error("No task your teams share has that id: list_team_tasks and search_team_chats give them.");
  const all = ok(await client.from("task_chats").select("id, kind, ordinal, title").eq("task_id", taskId).order("ordinal"));
  const chats = chatId ? all.filter((c) => c.id === chatId) : all;
  if (chats.length === 0) throw new Error(chatId ? `That task has no chat ${chatId}: its chats are ${all.map((c) => c.id).join(", ")}.` : "That task has no chats yet.");
  const messages = ok(await client.from("messages").select("chat_id, role, parts").in("chat_id", chats.map((c) => c.id)).order("seq"));
  const maker = makerOf(scope, task.creator_id);
  const said = (chat: string) => messages.filter((m) => m.chat_id === chat).map((m) => `${m.role === "user" ? maker : "Agent"}: ${wordsOf(m.parts)}`);
  return {
    title: task.title || "Untitled",
    by: byOf(scope, task.creator_id),
    team: scope.teams.get(task.org_id),
    repo: scope.repos.get(task.project_id) ?? "",
    status: task.status,
    ...(task.branch && { branch: task.branch }),
    ...(task.pr_url && { pullRequest: task.pr_url }),
    active: ago(task.updated_at),
    chats: chats.map((c) => ({ id: c.id, chat: chatName(c), transcript: clip(said(c.id).join("\n\n"), Math.floor(READ / chats.length)) })),
  };
}
