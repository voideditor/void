import type { DynamicToolUIPart, UIMessage } from "ai";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { AgentThread, Message } from "../../shared/types";
import { parseAs } from "../json";

/**
 * Where a coding agent keeps its chats: those in worktrees or their subfolders (each under the deepest worktree it's in), and one's
 * messages. And (`everywhere`, to bring them over: main/imports) every chat of its changed since `since`, anywhere but where `skip`
 * says, each `worktreePath` the folder it ran in; at most `perFolder` of a folder's, its newest, where reading one costs much;
 * `known`, the folders other apps were used in, for an agent whose records name a folder only by a hash of it (Gemini CLI's).
 */
export interface Everywhere {
  since: number;
  skip: (folder: string) => boolean;
  perFolder: number;
  known: string[];
}

export interface AgentSource {
  find: (worktrees: string[]) => Promise<AgentThread[]>;
  read: (id: string) => Promise<Message[]>;
  everywhere: (look: Everywhere) => Promise<AgentThread[]>;
}

export const gone = () => new Error("This chat isn’t there anymore.");

/** A field of another program's record that's what `schema` takes, else left out: a record is read as far as it's understood. */
export const opt = <T extends z.ZodType>(schema: T) => schema.optional().catch((): undefined => {});
/** A text or a yes-or-no field of another program's record: "" or false, if it isn't one. */
export const str = z.string().catch("");
export const flag = z.boolean().catch(false);

/** A list of another program's, as far as its items are what `schema` takes: the others left out (all, for what isn't a list). */
export const each = <T>(schema: z.ZodType<T>) =>
  z
    .array(z.unknown())
    .catch([])
    .transform((items) =>
      items.flatMap((item) => {
        const parsed = schema.safeParse(item);
        return parsed.success ? [parsed.data] : [];
      }),
    );

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const MAX = 20_000;
const clipText = (text: string) => (text.length > MAX ? `${text.slice(0, MAX)}\n…` : text);

/** Long inputs and outputs (whole files, say) cut short for showing. */
function clip(value: unknown): unknown {
  if (typeof value === "string") return clipText(value);
  if (Array.isArray(value)) return value.map(clip);
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clip(v)])) : value;
}

/** Builds the chat view's messages from an agent's record: the user's, and replies of text and tool calls. */
export class Transcript {
  readonly messages: Message[] = [];
  private reply: { message: Message; parts: UIMessage["parts"] } | null = null;
  private readonly calls = new Map<string, DynamicToolUIPart>();

  /** Text given again with the same id goes into the same message. */
  user(id: string, text: string, createdAt: number): void {
    const last = this.messages.at(-1);
    if (last?.role === "user" && last.id === id) last.text += `\n\n${text}`;
    else this.messages.push({ id, role: "user", text, createdAt });
    this.reply = null;
  }

  /** The agent's summary of an earlier record this one goes on from: not shown, but kept for continuing the chat. */
  summary(id: string, text: string, createdAt: number): void {
    this.messages.push({ id, role: "user", text, summary: true, createdAt });
    this.reply = null;
  }

  text(id: string, text: string, createdAt: number): void {
    const reply = this.current(id, createdAt);
    reply.message.text += text;
    reply.parts.push({ type: "text", text });
  }

  /** Shown as done, with no result until one comes (the record may stop before it); `title`, the agent's own words for it. */
  call(id: string, createdAt: number, call: { toolCallId: string; toolName: string | undefined; input: unknown; title?: string | undefined }): void {
    const { toolCallId, toolName = "tool", input, title } = call;
    const part: DynamicToolUIPart = { type: "dynamic-tool", toolCallId, toolName, ...(title ? { title } : {}), state: "output-available", input: clip(input ?? {}), output: undefined };
    this.calls.set(toolCallId, part);
    this.current(id, createdAt).parts.push(part);
  }

  result(toolCallId: string, output: string, failed: boolean): void {
    const call = this.calls.get(toolCallId);
    if (call) Object.assign(call, failed ? { state: "output-error", output: undefined, errorText: clipText(output) } : { output: { output: clipText(output) } });
  }

  private current(id: string, createdAt: number): { message: Message; parts: UIMessage["parts"] } {
    if (!this.reply) {
      const parts: UIMessage["parts"] = [];
      this.reply = { message: { id, role: "assistant", text: "", parts, createdAt }, parts };
      this.messages.push(this.reply.message);
    }
    return this.reply;
  }
}

/** A tool's result as text: as is, or the text in it (`output`, `content`, parts with `text`), or as JSON. */
export function outputText(output: unknown): string {
  const value = typeof output === "string" ? (parseJson(output) ?? output) : output;
  if (typeof value === "string") return value;
  const o = isRecord(value) ? value : {};
  const text = [o.output, o.content, o.contents, o.stdout, o.text].find((v) => typeof v === "string");
  if (typeof text === "string") return text;
  const parts: unknown = Array.isArray(value) ? value : o.content;
  return Array.isArray(parts) ? parts.map((part) => (isRecord(part) && typeof part.text === "string" ? part.text : "")).join("\n") : JSON.stringify(value);
}

/** The worktree `dir` is in, or null: the deepest one, as one can sit inside another. */
export const owner = (dir: string, worktrees: string[]): string | null =>
  worktrees.filter((w) => dir === w || dir.startsWith(w + path.sep)).reduce<string | null>((deepest, w) => (w.length > (deepest?.length ?? -1) ? w : deepest), null);

export function inWorktrees(column: string, worktrees: string[]): { sql: string; params: string[] } {
  return {
    sql: `(${worktrees.map(() => `${column} = ? OR substr(${column}, 1, length(?) + 1) = ? || '/'`).join(" OR ") || "0"})`,
    params: worktrees.flatMap((w) => [w, w, w]),
  };
}

export const oneLine = (text: string | null | undefined) => (text ?? "").trim().replace(/\n[\s\S]*/, "").trim().slice(0, 200);

export function* entries<T>(text: string, schema: z.ZodType<T>): Generator<T> {
  for (const line of text.split("\n")) {
    const entry = line.startsWith("{") ? parseAs(line, schema) : null;
    if (entry !== null) yield entry;
  }
}

/** The first and last `chunk` bytes of a file, or all of it in `head` when that's no more. */
export async function ends(file: string, size: number, chunk = 256 * 1024): Promise<{ head: string; tail: string }> {
  const handle = await open(file, "r");
  try {
    const read = async (position: number, length: number) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, position);
      return buffer.toString("utf8", 0, bytesRead);
    };
    return size <= 2 * chunk ? { head: await read(0, size), tail: "" } : { head: await read(0, chunk), tail: await read(size - chunk, chunk) };
  } finally {
    await handle.close();
  }
}

/** A file's whole lines from byte `start` on, a chunk at a time so the app stays responsive; with where the chunk's last one ended. */
async function* lines(file: string, start: number): AsyncGenerator<{ lines: string[]; end: number }> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(1 << 20);
    let end = start;
    let rest = Buffer.alloc(0);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, end + rest.length);
      if (bytesRead === 0) return;
      const data = Buffer.concat([rest, buffer.subarray(0, bytesRead)]);
      const cut = data.lastIndexOf(10) + 1;
      end += cut;
      rest = data.subarray(cut);
      yield { lines: data.toString("utf8", 0, cut).split("\n").slice(0, -1), end };
    }
  } finally {
    await handle.close();
  }
}

/** The first thing `pick` finds in a file's lines, read from the start: in its first `limit` bytes. */
export async function firstLine<T>(file: string, pick: (line: string) => T | undefined, limit = 8 << 20): Promise<T | undefined> {
  for await (const chunk of lines(file, 0)) {
    for (const line of chunk.lines) {
      const found = pick(line);
      if (found !== undefined) return found;
    }
    if (chunk.end >= limit) return undefined;
  }
  return undefined;
}

const logs = new Map<string, { offset: number; lines: number; transcript: Transcript; queue: Promise<unknown> }>();

/** A chat log's messages: one JSON entry a line, given to `add` with its line number. Logs only grow, so after the first time only what was added is read. */
export async function readLog<T>(file: string, schema: z.ZodType<T>, add: (transcript: Transcript, entry: T, line: string) => void): Promise<Message[]> {
  const log = logs.get(file) ?? { offset: 0, lines: 0, transcript: new Transcript(), queue: Promise.resolve() };
  // The few read last, for going back and forth: logs run to hundreds of MB.
  logs.delete(file);
  logs.set(file, log);
  if (logs.size > 4) logs.delete(logs.keys().next().value ?? "");
  // One read of a log at a time, each going on from where the last stopped.
  const read = log.queue.then(async () => {
    const size = await stat(file).then((s) => s.size, () => null);
    if (size === null) throw gone();
    // Smaller than what was read: written anew, so start over.
    if (size < log.offset) Object.assign(log, { offset: 0, lines: 0, transcript: new Transcript() });
    for await (const chunk of lines(file, log.offset)) {
      for (const line of chunk.lines) {
        const entry = parseAs(line, schema);
        if (entry !== null) add(log.transcript, entry, String(log.lines));
        log.lines++;
      }
      log.offset = chunk.end;
    }
    return log.transcript.messages;
  });
  log.queue = read.catch(() => {});
  return read;
}

export async function withDatabase<T>(file: string, query: (db: DatabaseSync) => T): Promise<T> {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return query(db);
  } finally {
    db.close();
  }
}

export const hasTable = (db: DatabaseSync, name: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

/** A VS Code–style editor's settings folder (Cursor's, VS Code's), which keeps each workspace's state. */
export function editorUserDir(app: string): string {
  const home = homedir();
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", app, "User");
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), app, "User");
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"), app, "User");
}

/** Each workspace storage folder's workspace folder (null for none, e.g. a multi-root workspace). */
const workspaceFolders = new Map<string, string | null>();

/** Those of its workspaces in `worktrees` (each under the one it's in); null, every one, each its own folder. */
export async function workspacesIn(userDir: string, worktrees: string[] | null): Promise<{ storage: string; worktreePath: string }[]> {
  const root = path.join(userDir, "workspaceStorage");
  const found: { storage: string; worktreePath: string }[] = [];
  for (const name of await list(root)) {
    const storage = path.join(root, name);
    let folder = workspaceFolders.get(storage);
    if (folder === undefined) {
      const json = await readFile(path.join(storage, "workspace.json"), "utf8").then(parseJson, (): undefined => {});
      if (json === undefined) continue; // not written yet
      const uri = isRecord(json) ? json.folder : null;
      folder = typeof uri === "string" && uri.startsWith("file:") ? fileURLToPath(uri) : null;
      workspaceFolders.set(storage, folder);
    }
    const worktreePath = folder && (worktrees ? owner(folder, worktrees) : folder);
    if (worktreePath) found.push({ storage, worktreePath });
  }
  return found;
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export const list = (dir: string) => readdir(dir).catch((): string[] => []);

/** The same failure every few seconds is logged once. */
const logged = new Set<string>();
export function logOnce(message: string): void {
  if (logged.has(message)) return;
  logged.add(message);
  console.error(message);
}
