import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { AgentThread } from "../../shared/types";
import { historyDatabase, readHistory } from "./codexHistory";
import { each, gone, inWorktrees, list, oneLine, opt, outputText, owner, parseJson, readLog, str, withDatabase, type AgentSource, type Transcript } from "./shared";

const Item = z.object({ type: str, role: str, content: each(z.object({ text: str })), name: opt(z.string()), arguments: opt(z.string()), input: opt(z.string()), call_id: opt(z.string()), output: opt(z.unknown()) });
const Line = z.object({ type: str, timestamp: str, payload: opt(Item) });
const time = z.coerce.number().catch(0);
const Row = z.object({ id: z.string(), cwd: z.string(), name: z.string().nullable(), title: z.string().nullable(), rollout_path: z.string(), created: time, updated: time });
type Row = z.infer<typeof Row>;

const logs = new Map<string, string>();
const home = () => process.env.CODEX_HOME ?? path.join(homedir(), ".codex");
const COLUMNS = "id, cwd, name, title, rollout_path, created_at * 1000 AS created, coalesce(updated_at_ms, updated_at * 1000) AS updated";

/** Codex: a SQLite database of threads, state_<version>.sqlite, and a log per thread (or, kept the newer way, its items in another: codexHistory.ts). */
export const codex: AgentSource = {
  async find(worktrees) {
    const where = inWorktrees("cwd", worktrees);
    // Not archived, and not a subagent's (whose source is a JSON object).
    const sql = `SELECT ${COLUMNS} FROM threads WHERE archived = 0 AND source NOT LIKE '{%' AND ${where.sql}`;
    return threadsOf(each(Row).parse((await withNewestDatabase((db) => db.prepare(sql).all(...where.params))) ?? []), (cwd) => owner(cwd, worktrees));
  },

  async read(id) {
    const file = logs.get(id) ?? (await withNewestDatabase((db) => db.prepare("SELECT rollout_path FROM threads WHERE id = ?").get(id)?.rollout_path));
    if (typeof file === "string" && (await stat(file).then((s) => s.isFile(), () => false))) return readLog(file, Line, add);
    // No log: its items, kept the newer way.
    const history = await historyDatabase(home());
    const messages = history ? await readHistory(history, id) : [];
    if (messages.length === 0) throw gone();
    return messages;
  },

  // Nor one `codex exec` ran, which no one typed to.
  async everywhere({ since, skip }) {
    const sql = `SELECT ${COLUMNS} FROM threads WHERE archived = 0 AND source NOT LIKE '{%' AND source != 'exec' AND coalesce(updated_at_ms, updated_at * 1000) >= ?`;
    return threadsOf(each(Row).parse((await withNewestDatabase((db) => db.prepare(sql).all(since))) ?? []), (cwd) => (skip(cwd) ? null : cwd));
  },
};

/** Its threads as chats, each in the folder `place` puts it in (none: left out), named; its log written as it goes on, the database less often. */
async function threadsOf(rows: Row[], place: (cwd: string) => string | null): Promise<AgentThread[]> {
  const found = await Promise.all(
    rows.map(async (row) => {
      const worktreePath = place(row.cwd);
      // Its name, which Codex gives it, else its first message.
      const title = oneLine(row.name || row.title);
      if (!worktreePath || !title) return [];
      const written = await stat(row.rollout_path).then((s) => s.mtimeMs, () => 0);
      logs.set(row.id, row.rollout_path);
      const updatedAt = Math.max(row.updated, written);
      return [{ id: row.id, agent: "codex" as const, worktreePath, title, createdAt: row.created || updatedAt, updatedAt }];
    }),
  );
  return found.flat();
}

async function withNewestDatabase<T>(query: (db: DatabaseSync) => T): Promise<T | null> {
  const newest = (await list(home()))
    .filter((name) => /^state_\d+\.sqlite$/.test(name))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .at(0);
  return newest ? withDatabase(path.join(home(), newest), query) : null;
}

type Item = z.infer<typeof Item>;

/** Each kind of tool call's input: a function's JSON arguments, or a custom tool's (apply_patch's) text. */
const CALLS = new Map<string, (item: Item) => unknown>([
  ["function_call", (item) => parseJson(item.arguments ?? "") ?? { arguments: item.arguments }],
  ["custom_tool_call", (item) => ({ input: item.input })],
]);
const RESULTS = new Set(["function_call_output", "custom_tool_call_output"]);

function add(transcript: Transcript, { type, timestamp, payload: item }: z.infer<typeof Line>, id: string): void {
  if (type !== "response_item" || !item) return;
  const at = Date.parse(timestamp) || 0;
  const said = item.content.map((part) => part.text).join("");
  const input = CALLS.get(item.type);
  // Codex adds the folder, its AGENTS.md and the like as the user's.
  if (item.type === "message" && item.role === "user") {
    if (said.trim() && !/^\s*(<|# AGENTS\.md instructions)/.test(said)) transcript.user(id, said.trim(), at);
  } else if (item.type === "message" && item.role === "assistant") {
    if (said.trim()) transcript.text(id, said, at);
  } else if (item.call_id && input) transcript.call(id, at, { toolCallId: item.call_id, toolName: item.name, input: input(item) });
  else if (item.call_id && RESULTS.has(item.type)) transcript.result(item.call_id, outputText(item.output), false);
}
