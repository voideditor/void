import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import type { AgentThread } from "../../shared/types";
import { each, flag, hasTable, inWorktrees, oneLine, opt, outputText, owner, parseJson, str, Transcript, withDatabase, type AgentSource } from "./shared";

/** A tool call as OpenCode keeps it, in either of its layouts: the older's result in `output` (or `error`), the newer's in `content`. */
const Tool = z.object({ status: opt(z.string()), input: opt(z.unknown()), output: opt(z.string()), error: opt(z.string()), content: opt(z.unknown()), title: opt(z.string()) });
type Tool = z.infer<typeof Tool>;
const Said = z.object({ text: str, content: each(z.object({ type: opt(z.string()), text: str, id: opt(z.string()), name: opt(z.string()), state: opt(Tool) })) }).catch({ text: "", content: [] });
const Part = z.object({ type: opt(z.string()), text: str, synthetic: flag, tool: opt(z.string()), callID: opt(z.string()), state: opt(Tool) }).catch({ text: "", synthetic: false });
const time = z.coerce.number().catch(0);
const SessionRow = z.object({ id: z.string(), directory: z.string(), title: z.string().nullable(), time_created: time, time_updated: time });
const MessageRow = z.object({ id: z.string(), type: z.string(), at: time, data: z.string() });
const PartRow = z.object({ message: z.string(), at: time, role: z.string().nullable(), id: z.string(), data: z.string() });

const database = () => path.join(process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local", "share"), "opencode", "opencode.db");

/** OpenCode: one SQLite database. Its newer layout (session_v2, session_message) has every session, older ones copied in; before it, sessions had messages made of parts. */
export const opencode: AgentSource = {
  find: (worktrees) => sessions(inWorktrees("directory", worktrees), (directory) => owner(directory, worktrees)),
  everywhere: ({ since, skip }) => sessions({ sql: "time_updated >= ?", params: [String(since)] }, (directory) => (skip(directory) ? null : directory)),

  async read(id) {
    return withDatabase(database(), (db) => {
      const transcript = new Transcript();
      if (!(hasTable(db, "session_message") && readNewer(db, id, transcript)) && hasTable(db, "part")) readOlder(db, id, transcript);
      return transcript.messages;
    });
  },
};

/** Its sessions `where` says, each in the folder `place` puts it in (none: left out). */
async function sessions(where: { sql: string; params: string[] }, place: (directory: string) => string | null): Promise<AgentThread[]> {
  if (!(await stat(database()).then((s) => s.isFile(), () => false))) return [];
  return withDatabase(database(), (db) => {
    const newer = hasTable(db, "session_v2");
    // Not archived, and not a subagent's (which has a parent).
    const sql = `SELECT id, directory, title, time_created, time_updated FROM ${newer ? "session_v2" : "session"} WHERE parent_id IS NULL AND time_archived IS NULL AND ${where.sql}`;
    // Untitled until OpenCode names it after the first message: that message, or left out if none.
    const first = newer
      ? db.prepare("SELECT json_extract(data, '$.text') AS text FROM session_message WHERE session_id = ? AND type = 'user' ORDER BY seq LIMIT 1")
      : db.prepare(
          `SELECT json_extract(p.data, '$.text') AS text FROM message m JOIN part p ON p.message_id = m.id
           WHERE m.session_id = ? AND json_extract(m.data, '$.role') = 'user' AND json_extract(p.data, '$.type') = 'text'
           ORDER BY m.time_created, p.id LIMIT 1`,
        );
    return each(SessionRow).parse(db.prepare(sql).all(...where.params)).flatMap((row) => {
      const worktreePath = place(row.directory);
      const asked = first.get(row.id)?.text;
      const title = oneLine(row.title || (typeof asked === "string" ? asked : ""));
      const updatedAt = row.time_updated;
      return worktreePath && title ? [{ id: row.id, agent: "opencode" as const, worktreePath, title, createdAt: row.time_created || updatedAt, updatedAt }] : [];
    });
  });
}

/** A session's messages in the newer layout; false with none there. */
function readNewer(db: DatabaseSync, id: string, transcript: Transcript): boolean {
  const rows = db.prepare("SELECT id, type, time_created AS at, data FROM session_message WHERE session_id = ? ORDER BY seq").all(id);
  for (const row of each(MessageRow).parse(rows)) {
    const said = Said.parse(parseJson(row.data));
    if (row.type === "user" && said.text.trim()) transcript.user(row.id, said.text.trim(), row.at);
    if (row.type !== "assistant") continue;
    for (const item of said.content) {
      if (item.type === "text" && item.text.trim()) transcript.text(row.id, item.text, row.at);
      else if (item.type === "tool" && item.id) addTool(transcript, row.id, row.at, { id: item.id, name: item.name, state: item.state });
    }
  }
  return rows.length > 0;
}

function readOlder(db: DatabaseSync, id: string, transcript: Transcript): void {
  const sql = `SELECT m.id AS message, m.time_created AS at, json_extract(m.data, '$.role') AS role, p.id, p.data FROM message m
    JOIN part p ON p.message_id = m.id WHERE m.session_id = ? ORDER BY m.time_created, p.id`;
  for (const row of each(PartRow).parse(db.prepare(sql).all(id))) {
    const part = Part.parse(parseJson(row.data));
    if (part.type === "text" && part.text.trim() && !part.synthetic) {
      if (row.role === "user") transcript.user(row.message, part.text.trim(), row.at);
      else transcript.text(row.message, part.text, row.at);
    } else if (part.type === "tool") addTool(transcript, row.message, row.at, { id: part.callID ?? row.id, name: part.tool, state: part.state });
  }
}

function addTool(transcript: Transcript, message: string, at: number, { id, name, state }: { id: string; name: string | undefined; state: Tool | undefined }): void {
  transcript.call(message, at, { toolCallId: id, toolName: name, input: state?.input, title: state?.title });
  if (state?.status === "completed") transcript.result(id, state.output ?? outputText(state.content ?? ""), false);
  else if (state?.status === "error") transcript.result(id, state.error ?? outputText(state.content ?? ""), true);
}
