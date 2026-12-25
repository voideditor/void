import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import type { AgentThread } from "../../shared/types";
import { parseAs } from "../json";
import { each, ends, entries, firstLine, flag, gone, list, oneLine, opt, owner, readLog, str, type AgentSource, type Transcript } from "./shared";

const Text = z.union([z.string(), each(z.object({ text: str }))]);
const Block = z.object({ type: str, text: str, id: opt(z.string()), name: opt(z.string()), input: opt(z.unknown()), tool_use_id: opt(z.string()), content: Text, is_error: flag });
const Entry = z.object({
  type: str, subtype: opt(z.string()), uuid: opt(z.string()), timestamp: str, cwd: opt(z.string()),
  isMeta: flag, isSidechain: flag, isCompactSummary: flag, isVisibleInTranscriptOnly: flag,
  customTitle: opt(z.string()), aiTitle: opt(z.string()), summary: opt(z.string()),
  message: z.object({ content: z.union([z.string(), each(Block)]) }).catch({ content: [] }),
});
type Entry = z.infer<typeof Entry>;

/** How a log starts: its first message's id, and whether that's a summary of an earlier log. */
type Start = { first: string; continued: boolean };
type Session = { cwd: string; title: string; started: number };

const projects = () => path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(homedir(), ".claude"), "projects");

const sessions = new Map<string, { size: number; mtimeMs: number; session: Session | null }>();
const logs = new Map<string, string>();
const starts = new Map<string, Start>();

/** Claude Code: a log per session, in projects/<the folder's path, non-alphanumerics as "-">/<session id>.jsonl. */
export const claude: AgentSource = {
  async find(worktrees) {
    const root = projects();
    // Long paths are cut at 200 characters, plus a hash. A worktree's subfolders' names start the same, and so can other
    // folders' (`/a/b-c` for `/a/b`): the log's own record of its folder tells them apart.
    const keys = worktrees.map((w) => w.replace(/[^a-zA-Z0-9]/g, "-").slice(0, 200));
    const dirs = (await list(root)).filter((dir) => keys.some((key) => dir === key || dir.startsWith(`${key}-`)));
    const files = await Promise.all(dirs.map(async (dir) => (await list(path.join(root, dir))).map((name) => path.join(root, dir, name))));
    // agent-*: subagents' logs, in older versions.
    const found = await Promise.all(files.flat().filter((file) => file.endsWith(".jsonl") && !path.basename(file).startsWith("agent-")).map((file) => logOf(file, worktrees)));
    return conversations(found.filter((log) => log !== null));
  },

  async read(id) {
    const file = logs.get(id) ?? (await findLog(id));
    if (!file) throw gone();
    return readLog(file, Entry, add);
  },

  // A folder of logs is one folder's sessions: its newest described till `perFolder` are found, the folder left as soon as one
  // says it's to be skipped.
  async everywhere({ since, skip, perFolder }) {
    const found: { thread: AgentThread; start: Start | undefined }[] = [];
    for (const dir of await list(projects())) {
      let kept = 0;
      for (const { file, info } of await recentLogs(path.join(projects(), dir), since)) {
        if (kept >= perFolder) break;
        const session = await describe(file, info);
        if (!session) continue;
        if (skip(session.cwd)) break;
        const id = path.basename(file, ".jsonl");
        logs.set(id, file);
        found.push({ thread: { id, agent: "claude", worktreePath: session.cwd, title: session.title, createdAt: session.started || info.mtimeMs, updatedAt: info.mtimeMs }, start: await startOf(file) });
        kept++;
      }
    }
    return conversations(found);
  },
};

/** A folder's logs written to since `since`, the newest first (subagents' aside). */
async function recentLogs(dir: string, since: number): Promise<{ file: string; info: { size: number; mtimeMs: number } }[]> {
  const names = (await list(dir)).filter((name) => name.endsWith(".jsonl") && !name.startsWith("agent-"));
  const files = await Promise.all(names.map(async (name) => ({ file: path.join(dir, name), info: await stat(path.join(dir, name)).catch(() => null) })));
  return files.flatMap(({ file, info }) => (info && info.mtimeMs >= since ? [{ file, info }] : [])).sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
}

async function logOf(file: string, worktrees: string[]): Promise<{ thread: AgentThread; start: Start | undefined } | null> {
  const info = await stat(file).catch(() => null);
  const session = info && (await describe(file, info));
  const worktreePath = session && owner(session.cwd, worktrees);
  if (!info || !session || !worktreePath) return null;
  const id = path.basename(file, ".jsonl");
  logs.set(id, file);
  return { thread: { id, agent: "claude", worktreePath, title: session.title, createdAt: session.started || info.mtimeMs, updatedAt: info.mtimeMs }, start: await startOf(file) };
}

/**
 * The folder a session ran in, when it started and its title, from the start and end of its log: the name it was given,
 * else the title Claude wrote, else the first message. Sessions with neither a name nor a message from the user were never
 * used, and are left out; so are Void's own, run through Claude Code here (its tools, named as its MCP server's, said at
 * their start): they're its chats already.
 */
async function describe(file: string, { size, mtimeMs }: { size: number; mtimeMs: number }): Promise<Session | null> {
  const cached = sessions.get(file);
  if (cached?.size === size && cached.mtimeMs === mtimeMs) return cached.session;
  const { head, tail } = await ends(file, size);
  const session = head.includes('"mcp__void__') ? null : sessionIn(head, tail);
  sessions.set(file, { size, mtimeMs, session });
  return session;
}

/** A session as the start and end of its log have it (describe). */
function sessionIn(head: string, tail: string): Session | null {
  let cwd: string | undefined;
  let prompt: string | undefined;
  let started = 0;
  // Written again as the session goes on, so the last one is the latest.
  const titles = new Map<string, string>();
  for (const entry of entries(`${head}\n${tail}`, Entry)) {
    cwd ??= entry.cwd;
    prompt ??= typed(entry);
    // NaN until a time is found: it's read with ||.
    started ||= Date.parse(entry.timestamp);
    const title = entry.customTitle ?? entry.aiTitle ?? entry.summary;
    if (title !== undefined && TITLES.includes(entry.type)) titles.set(entry.type, title);
  }
  const title = oneLine(TITLES.map((type) => titles.get(type)).find((t) => t !== undefined) ?? prompt);
  // A name, or else a message typed: a long session's can both be past the parts read.
  return cwd && title ? { cwd, title, started } : null;
}

/** The entries that title a session, the first of them its name. */
const TITLES = ["custom-title", "ai-title", "summary"];

/** What the user typed, if this is their message: not a tool result, a command, or a note Claude Code added. */
function typed(entry: Entry): string | undefined {
  if (entry.type !== "user" || entry.isMeta || entry.isSidechain || entry.isCompactSummary || entry.isVisibleInTranscriptOnly) return undefined;
  const { content } = entry.message;
  const texts = typeof content === "string" ? [content] : content.map((block) => (block.type === "text" ? block.text : ""));
  // Commands, their output and reminders come wrapped in tags; interruptions in brackets.
  const kept = texts.filter((text) => text.trim() && !/^\s*(<|\[Request interrupted)/.test(text));
  return kept.length > 0 ? kept.join("\n\n").trim() : undefined;
}

/**
 * Claude Code copies a conversation into a new log when it's resumed (starting with the same message) or continued once it
 * ran out of context (starting with a summary, under the same name). Each conversation shows once: as its newest log, from
 * when the conversation started.
 */
function conversations(found: { thread: AgentThread; start: Start | undefined }[]): AgentThread[] {
  const groups: AgentThread[][] = [];
  const byFirst = new Map<string, AgentThread[]>();
  const byName = new Map<string, AgentThread[]>();
  for (const { thread, start } of [...found].sort((a, b) => a.thread.createdAt - b.thread.createdAt)) {
    const name = `${thread.worktreePath}\n${thread.title}`;
    let group = (start && byFirst.get(start.first)) || (start?.continued ? byName.get(name) : undefined);
    if (group) group.push(thread);
    else groups.push((group = [thread]));
    if (start) byFirst.set(start.first, group);
    byName.set(name, group);
  }
  return groups.map((group) => {
    const newest = group.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a));
    return { ...newest, createdAt: Math.min(...group.map((t) => t.createdAt)) };
  });
}

/** How a log starts; its first message can come after large file snapshots. */
async function startOf(file: string): Promise<Start | undefined> {
  const known = starts.get(file);
  if (known) return known;
  const start = await firstLine(file, (line) => {
    const entry = line.includes('"uuid"') ? parseAs(line, Entry) : null;
    return entry?.uuid ? { first: entry.uuid, continued: entry.type === "system" && entry.subtype === "compact_boundary" } : undefined;
  }).catch((): undefined => {});
  if (start) starts.set(file, start);
  return start;
}

async function findLog(id: string): Promise<string | null> {
  for (const dir of await list(projects())) {
    const file = path.join(projects(), dir, `${id}.jsonl`);
    if (await stat(file).then((s) => s.isFile(), () => false)) return file;
  }
  return null;
}

const blockText = (content: z.infer<typeof Text>) => (typeof content === "string" ? content : content.map((part) => part.text).join("\n"));

function add(transcript: Transcript, entry: Entry, line: string): void {
  if (entry.isSidechain) return;
  const id = entry.uuid ?? line;
  const at = Date.parse(entry.timestamp) || 0;
  const { content } = entry.message;
  const blocks = Array.isArray(content) ? content : [];
  if (entry.type === "user") {
    // A log continued from an earlier one starts with Claude Code's summary of it.
    if (entry.isCompactSummary && transcript.messages.length === 0) transcript.summary(id, blockText(content), at);
    const prompt = typed(entry);
    if (prompt) transcript.user(id, prompt, at);
  }
  for (const block of blocks) addBlock(transcript, entry.type, block, { id, at });
}

/** Tool results come back as the user's turn; text and tool calls are the assistant's. */
function addBlock(transcript: Transcript, by: string, block: z.infer<typeof Block>, { id, at }: { id: string; at: number }): void {
  if (by === "user" && block.type === "tool_result" && block.tool_use_id) transcript.result(block.tool_use_id, blockText(block.content), block.is_error);
  else if (by === "assistant" && block.type === "text" && block.text.trim()) transcript.text(id, block.text, at);
  else if (by === "assistant" && block.type === "tool_use" && block.id) transcript.call(id, at, { toolCallId: block.id, toolName: block.name, input: block.input });
}
