import { z } from "zod";
import { taskStatus, type TaskStatus } from "../../shared/kanban";
import { tintOf, type Label } from "../../shared/labels";
import { isHiddenChat, type Message, type Thread, type ThreadHead, type ThreadInfo } from "../../shared/types";
import { liveReply, replyingThreads } from "../ai";
import { runningSubagents } from "../backgroundChats";
import { messageOf } from "../cli-agents/types";
import { projectWorktreeStatus } from "../projects";
import { pendingRequests } from "../requests";
import { boardRepo } from "../state";
import { lastStatuses } from "../status";
import type { Store, StoredProject } from "../store";
import { ago, readTeamChat, snippet, teamChats, teamHits, timeOf, whoTakesMe, type ChatEntry, type ChatFilters, type ChatKind } from "../teamChats";
import { timeLimited } from "../timeLimit";
import { linesOf, textOf } from "../transcript";
import { tool, type ToolContext } from "./context";
import { groupWords, lookWords, taskLabels } from "./groups";

/**
 * The user's chats and their team's, as Claude's agents read their other sessions: listed, searched (what was said and run
 * in them), and read (their words and tool calls, the newest first, paged back), with the same filters for each: whose,
 * which teams, project, branch, group, status, kind, title, when. This computer's own (every one: private ones too), and the
 * team's shared tasks', from the cloud (teamChats.ts): teammates' and the user's other computers'. Groups are this
 * computer's (agent/groups.ts): the cloud's chats are in none.
 */

const LISTED = 50;
const MOST_LISTED = 200;
const HITS = 20;
const MOST_HITS = 50;
const READ_MESSAGES = 40;
const MOST_MESSAGES = 200;
const READ_CHARS = 40_000;
/** What of a tool call's result search_chats looks in; what a task was asked, cut to. */
const SEARCHED_CHARS = 20_000;
const ASKED = 400;
/** How long a lookup waits for a project's pull requests: git stuck there (a drive that's gone), its tasks are said as last read. */
const WAIT_MS = 3_000;

const STATUSES = ["needs_you", "working", "ready", "in_pr", "unassigned", "done"] as const satisfies readonly TaskStatus[];
const KINDS = ["task", "agent", "side", "background"] as const satisfies readonly ChatKind[];

const filters = {
  who: z.string().optional().describe('Whose: "me" (the user\'s, here and on their other computers), "others" (their teammates\'), or a teammate by name, first name or GitHub login; everyone\'s if not given'),
  teams: z.enum(["current", "all"]).optional().describe('The team\'s of "current" (the default: the one this task is shared with) or of "all" the user\'s teams'),
  project: z.string().optional().describe("Only those in this project: its name, or its repository (owner/name)"),
  branch: z.string().optional().describe("Only those whose branch (worktree) has this in its name"),
  group: z.string().optional().describe("Only those whose task is in this group of the user's: its name, its color (red, blue…), or its look (red tag, green check circle). Only this computer's chats are in groups"),
  status: z
    .array(z.enum(STATUSES))
    .optional()
    .describe("Only those whose task is: needs_you (waiting on whoever made it), working, ready (to review), in_pr (its pull request open), unassigned (saved, never started), done"),
  kind: z.array(z.enum(KINDS)).optional().describe("Only these: task (a task's own chat, its Main agent's), agent (one of its agents'), side (a side chat), background (a background agent's)"),
  title: z.string().optional().describe("Only those whose title, or their task's, has this in it"),
  since: z.string().optional().describe("Only those active since then: a date (2026-12-01), a time, or days back (7d)"),
  until: z.string().optional().describe("Only those last active before then: a date, a time, or days back"),
  include_archived: z.boolean().optional().describe("This computer's archived chats too, and those of projects removed from the app (on no board): not by default"),
};

/** One of this computer's chats, with what the tools say of it. */
type Local = { thread: ThreadInfo; entry: ChatEntry };

/** A chat's messages, its reply going (if it's writing one) last: so another agent sees what it's doing now, as the team does. */
function messagesOf(thread: Thread): { messages: Message[]; going: string | null } {
  const live = replyingThreads().includes(thread.id) ? liveReply(thread.id) : null;
  if (!live || thread.messages.some((m) => m.id === live.id)) return { messages: thread.messages, going: null };
  const reply: Message = { id: live.id, role: "assistant", text: textOf(live.parts), parts: live.parts, createdAt: Date.now() };
  return { messages: [...thread.messages, reply], going: live.id };
}

/** Each chat's task (its worktree's, a branch's task's; one without a folder, its own), and each task's first chat. */
function tasksOf(threads: ThreadInfo[], branches: Record<string, string>) {
  const keyOf = (t: ThreadHead) => {
    const worktree = t.worktreePath;
    if (!worktree) return t.id;
    return Object.hasOwn(branches, worktree) ? (branches[worktree] ?? worktree) : worktree;
  };
  const roots = new Map<string, ThreadInfo>();
  for (const t of [...threads].sort((a, b) => a.createdAt - b.createdAt)) {
    const key = keyOf(t);
    const own = t.worktreePath === null ? t.id === key : t.worktreePath === key;
    if (own && !t.role && !t.archivedAt && !roots.has(key)) roots.set(key, t);
  }
  return { keyOf, roots };
}

const kindOf = (t: ThreadHead, root: ThreadHead | undefined): ChatKind => {
  if (t.role === "agent" || t.role === "side" || t.role === "background") return t.role;
  return root?.id === t.id ? "task" : "agent";
};

/** Each task's status, as its board has it (its chats, what waits on the user, its pull request), worked out once each. */
function statuses(threads: ThreadInfo[], keyOf: (t: ThreadHead) => string) {
  const merges = new Map<string, Promise<Awaited<ReturnType<typeof projectWorktreeStatus>>>>();
  const known = new Map<string, Promise<TaskStatus>>();
  const replying = new Set(replyingThreads());
  return (key: string, root: ThreadHead | undefined): Promise<TaskStatus> => {
    const was = known.get(key);
    if (was) return was;
    const status = (async () => {
      const chats = threads.filter((t) => keyOf(t) === key && !t.archivedAt).sort((a, b) => Number(b.id === root?.id) - Number(a.id === root?.id));
      const project = root?.projectId ?? chats[0]?.projectId;
      let merge = project ? merges.get(project) : undefined;
      // Only whether each has a pull request open or merged: as last read will do (no worktree in focus), not all read afresh.
      if (project && !merge) merges.set(project, (merge = timeLimited(WAIT_MS, "Git is late.", () => projectWorktreeStatus(project, [])).catch(lastStatuses)));
      const worktrees: Partial<Record<string, { merge?: string }>> = (await merge) ?? {};
      const state = worktrees[key]?.merge;
      return taskStatus(chats, { replying, requests: pendingRequests(), subagents: runningSubagents(), merge: state === "pr-open" || state === "merged" ? state : "none" });
    })();
    known.set(key, status);
    return status;
  };
}

/** Whether a project's this one: by its name, or its repository on GitHub. */
async function projectIs(project: StoredProject | undefined, wanted: string): Promise<boolean> {
  if (!project) return false;
  const q = wanted.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^github\.com\//, "").replace(/(?:\.git)?\/*$/, "");
  if (project.name.toLowerCase() === q) return true;
  const repo = project.path ? (await boardRepo(project))?.replace(/^github\.com\//, "") : null;
  return !!repo && (repo === q || repo.endsWith(`/${q}`));
}

/** A thread past the filters that are its own (not its task's status, nor its project): its kind and task's first chat, or null. */
function passes(thread: ThreadHead, f: ChatFilters, root: ThreadHead | undefined, window: { since: number; until: number }): ChatKind | null {
  if ((thread.archivedAt !== undefined && !f.include_archived) || thread.updatedAt < window.since || thread.updatedAt > window.until) return null;
  const kind = kindOf(thread, root);
  const title = f.title?.trim().toLowerCase();
  if (f.kind?.length && !f.kind.includes(kind)) return null;
  if (title && ![thread.title, root?.title ?? ""].some((t) => t.toLowerCase().includes(title))) return null;
  if (f.branch && !thread.worktreeLabel.toLowerCase().includes(f.branch.trim().toLowerCase())) return null;
  return kind;
}

/**
 * One of this computer's chats as the tools say it: its task's (`root`), its project's name, its task's status and group
 * (none, null); `gone`, archived, or its project removed from the app (on no board).
 */
function entryOf(thread: ThreadInfo, { kind, root, project, status, group, gone }: { kind: ChatKind; root: ThreadHead | undefined; project: string; status: TaskStatus; group: Label | null; gone: boolean }): ChatEntry {
  const asked = kind === "task" ? thread.asked : null;
  return {
    id: thread.id,
    title: thread.title,
    ...(kind !== "task" && root && { task: root.title }),
    kind,
    by: "you",
    on: "this computer",
    project,
    ...(thread.worktreeLabel && { branch: thread.worktreeLabel }),
    status,
    ...(group && { group: groupWords(group) }),
    active: ago(thread.updatedAt),
    ...(asked && { asked: asked.length > ASKED ? `${asked.slice(0, ASKED - 1)}…` : asked }),
    ...(gone && { archived: true }),
    at: thread.updatedAt,
  };
}

/** What localChats reads once: the projects by id, each chat's task and its status and group, and the filters' window. */
type Seen = {
  named: Map<string, StoredProject>;
  keyOf: (t: ThreadHead) => string;
  roots: Map<string, ThreadInfo>;
  statusOf: ReturnType<typeof statuses>;
  groupOf: (t: ThreadHead) => Label | null;
  window: { since: number; until: number };
};

/**
 * Whether a group's the one asked for: by its name, its color, its look (`red tag`), or all as the tools give them
 * (`Bugs (red tag)`), in any case.
 */
function groupIs(group: Label | null, wanted: string): boolean {
  const q = wanted.trim().toLowerCase();
  return !!group && [group.name.trim(), tintOf(group), lookWords(group), groupWords(group)].some((said) => !!said && said.toLowerCase() === q);
}

/** A chat's project and its name; one removed from the app said so (its chats on no board, as an archived one's). */
function projectOf(thread: ThreadHead, named: Map<string, StoredProject>) {
  const project = thread.projectId ? named.get(thread.projectId) : undefined;
  const removed = project?.removedAt !== undefined;
  return { project, removed, name: project ? `${project.name}${removed ? " (removed)" : ""}` : "" };
}

/** One of this computer's chats, if the filters leave it (one of a removed project's only with the archived), with what's said of it. */
async function localOf(thread: ThreadInfo, me: string, f: ChatFilters, seen: Seen): Promise<Local | null> {
  const root = seen.roots.get(seen.keyOf(thread));
  const kind = thread.id === me ? null : passes(thread, f, root, seen.window);
  const { project, removed, name } = projectOf(thread, seen.named);
  if (!kind || (removed && !f.include_archived) || (f.project && !(await projectIs(project, f.project)))) return null;
  // Its group before its status, which can take reading its project's worktrees.
  const group = seen.groupOf(thread);
  if (f.group !== undefined && !groupIs(group, f.group)) return null;
  const status = await seen.statusOf(seen.keyOf(thread), root);
  if (f.status?.length && !f.status.includes(status)) return null;
  return { thread, entry: entryOf(thread, { kind, root, project: name, status, group, gone: removed || thread.archivedAt !== undefined }) };
}

/** This computer's chats the filters leave (none for others' only), each with what the tools say of it; never this chat. */
async function localChats(ctx: ToolContext, store: Store, f: ChatFilters): Promise<Local[]> {
  if (!(await whoTakesMe(ctx.threadId, f.who))) return [];
  const [threads, projects, { branches }, labels] = await Promise.all([store.threads(), store.projects(), store.layout(), store.labels()]);
  const { keyOf, roots } = tasksOf(threads, branches);
  const window = { since: f.since === undefined ? -Infinity : timeOf(f.since), until: f.until === undefined ? Infinity : timeOf(f.until) };
  const groupOf = labels.length === 0 ? () => null : taskLabels(threads, branches, labels);
  const seen: Seen = { named: new Map(projects.map((p) => [p.id, p])), keyOf, roots, statusOf: statuses(threads, keyOf), groupOf, window };
  // A PR review's chat, or a reviewer agent's from before, is no chat of the user's to read. All at once: projects that are
  // late are waited for together.
  const found = await Promise.all(threads.filter((t) => !isHiddenChat(t)).map((t) => localOf(t, ctx.threadId, f, seen)));
  return found.filter((local) => local !== null);
}

/** The team's part, or what went wrong reading it (said, not thrown: this computer's chats are still there). */
async function teamPart<T>(read: () => Promise<T>): Promise<{ got: T | null; error?: string }> {
  try {
    return { got: await read() };
  } catch (err) {
    return { got: null, error: `The team's chats couldn't be read: ${messageOf(err)}` };
  }
}

const ids = async (store: Store) => new Set((await store.threads()).map((t) => t.id));
const shownOf = ({ at: _, ...entry }: ChatEntry) => entry;

function listTool(ctx: ToolContext, store: Store) {
  return tool({
    description:
      "The user's chats in this app and their team's, most recently active first: on this computer (every one), and the tasks their teams share, teammates' and theirs from other computers. Each its id (read_chat and, where available, message_chat take it), title, its task's (if it isn't the task's own), kind, who made it, where it is, project, branch, status, group (the one the user put its task in, by title and look, as \"Bugs (red tag)\" or \"Done (green check circle)\": their rows show only the look; only this computer's chats have one), pull request, when it was last active, and (a task's own) what it was asked. The filters narrow it; search_chats searches what was said and done in them.",
    inputSchema: z.object({ ...filters, limit: z.number().int().min(1).max(MOST_LISTED).optional().describe(`How many, at most (${LISTED} if not given)`) }),
    execute: async ({ limit = LISTED, ...f }) => {
      const local = await localChats(ctx, store, f);
      const here = await ids(store);
      const team = await teamPart(() => teamChats(ctx.threadId, f, here));
      const all = [...local.map((l) => l.entry), ...(team.got?.chats ?? [])].sort((a, b) => b.at - a.at);
      return {
        count: Math.min(all.length, limit),
        chats: all.slice(0, limit).map(shownOf),
        ...(all.length > limit && { more: `${all.length - limit} more: narrow it with the filters, or raise limit.` }),
        ...(team.got && { teams: team.got.teams }),
        ...(team.error && { error: team.error }),
      };
    },
  });
}

/** The newest of a chat's messages with every one of `words` in it, its words and tool calls (results and all), if any. */
function hitIn(thread: Thread, words: string[]) {
  const { messages, going } = messagesOf(thread);
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message) continue;
    const text = linesOf(message, { resultChars: SEARCHED_CHARS, going: message.id === going }).join("\n");
    const lower = text.toLowerCase();
    if (words.every((w) => lower.includes(w))) return { through: message.id, text };
  }
  return null;
}

function searchTool(ctx: ToolContext, store: Store) {
  return tool({
    description:
      "Search the user's local chats and shared team conversations, including live replies. Only local chats include tool calls and their results. Finds the messages with every word, in any order, ignoring case; one hit a chat (its newest such message), with the words around them: chats with the exact phrase first, then the most recent. The same filters as list_chats. read_chat reads one; with the hit's through, up to the message found.",
    inputSchema: z.object({ query: z.string().min(2).describe("The words to look for"), ...filters, limit: z.number().int().min(1).max(MOST_HITS).optional().describe(`How many hits, at most (${HITS} if not given)`) }),
    execute: async ({ query, limit = HITS, ...f }) => {
      const phrase = query.toLowerCase().trim();
      const words = phrase.split(/\s+/).filter(Boolean);
      // Each chat's messages read from its file in turn, never all at once (nor kept after).
      const local: (ChatEntry & NonNullable<ReturnType<typeof hitIn>>)[] = [];
      for (const { thread, entry } of await localChats(ctx, store, f)) {
        const whole = await store.whole(thread.id, { keep: false });
        const hit = whole && hitIn(whole, words);
        if (hit) local.push({ ...entry, ...hit });
      }
      const here = await ids(store);
      const team = await teamPart(() => teamHits(ctx.threadId, query, f, here));
      const hits = [...local, ...(team.got ?? [])]
        .map((hit) => ({ hit, whole: hit.text.toLowerCase().includes(phrase) }))
        .sort((a, b) => Number(b.whole) - Number(a.whole) || b.hit.at - a.hit.at)
        .slice(0, limit)
        .map(({ hit: { text, ...hit } }) => ({ ...shownOf(hit), snippet: snippet(text, query) }));
      return { count: hits.length, hits, ...(team.error && { error: team.error }) };
    },
  });
}

/** A chat's messages to read: at most `limit`, the newest, before `before` (else through `through`); the first of them, if there are more. */
function page(messages: Message[], limit: number, { before, through }: { before?: string | undefined; through?: string | undefined }) {
  const cursor = before ?? through;
  const at = cursor === undefined ? messages.length : messages.findIndex((m) => m.id === cursor);
  if (at < 0) throw new Error(`That chat has no message ${cursor}: pass the earlier read_chat gave, or a hit's through from search_chats.`);
  const end = before === undefined && through !== undefined ? at + 1 : at;
  const start = Math.max(0, end - limit);
  return { shown: messages.slice(start, end), earlier: start > 0 ? messages[start]?.id : undefined };
}

function readTool(ctx: ToolContext, store: Store) {
  return tool({
    description: `One of the user's chats or their team's, by its id (from list_chats or search_chats): its newest messages (${READ_MESSAGES} unless limit says), oldest of them first, with teammate names and a mark on live replies. Only local chats include tool calls and their results. With earlier in what it gives, there's more before: pass it as before for the messages before these.`,
    inputSchema: z.object({
      id: z.string(),
      limit: z.number().int().min(1).max(MOST_MESSAGES).optional().describe(`How many messages, at most (${READ_MESSAGES} if not given)`),
      before: z.string().optional().describe("Only the messages before this one: an earlier read_chat's earlier"),
      through: z.string().optional().describe("Only the messages up to this one, and it: a search_chats hit's through"),
    }),
    execute: async ({ id, limit = READ_MESSAGES, before, through }) => {
      const thread = await store.thread(id);
      if (!thread) return readTeamChat(ctx.threadId, id, { limit, before, through });
      const { messages, going } = messagesOf(thread);
      const { shown, earlier } = page(messages, limit, { before, through });
      const transcript = shown.map((m) => linesOf(m, { going: m.id === going }).join("\n")).join("\n\n");
      // Too long, its newest kept: what's cut is the earliest, which earlier still leads back to.
      const kept = transcript.length > READ_CHARS ? `…\n${transcript.slice(transcript.length - READ_CHARS)}` : transcript;
      return { title: thread.title, on: "this computer", ...(thread.worktreeLabel && { branch: thread.worktreeLabel }), messages: messages.length, transcript: kept, ...(earlier && { earlier }) };
    },
  });
}

export function historyTools(ctx: ToolContext, store: Store) {
  return { list_chats: listTool(ctx, store), search_chats: searchTool(ctx, store), read_chat: readTool(ctx, store) };
}
