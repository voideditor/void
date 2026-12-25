import { stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Message } from "../../shared/types";
import { each, opt, outputText, str, Transcript, withDatabase } from "./shared";

/**
 * A Codex thread kept the newer way (its history_mode `paginated`): its items in thread_history_<version>.sqlite, as its
 * app-server says them (cli-agents/codex.ts), with no log of its own to read. Each item's words or call as a chat shows it.
 */

const Row = z.object({ id: z.string(), at: z.coerce.number().catch(0), json: z.string() });
const Text = each(z.object({ type: opt(z.string()), text: str }));
const Change = z.object({ path: str });
const Item = z.object({
  type: str, text: str, content: Text, command: str, aggregatedOutput: opt(z.string().nullable()), exitCode: opt(z.number().nullable()), status: str,
  changes: each(Change), server: str, tool: str, arguments: opt(z.unknown()), result: opt(z.unknown()), error: opt(z.object({ message: str }).nullable()),
  query: opt(z.string().nullable()), contentItems: Text, success: opt(z.boolean().nullable()),
});
type Item = z.infer<typeof Item>;

/** `bash -lc "…"` as what it runs, as the app shows a Codex command (cli-agents/codex.ts). */
const unwrapShell = (command: string) => /^(?:\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim())?.[2] ?? command;
const failed = (item: Item) => item.status === "failed" || item.status === "declined";

/** The newest history database in Codex's folder, if there's one. */
export async function historyDatabase(home: string): Promise<string | null> {
  for (let version = 9; version >= 1; version--) {
    const file = path.join(home, `thread_history_${version}.sqlite`);
    if (await stat(file).then((s) => s.isFile(), () => false)) return file;
  }
  return null;
}

/** A thread's messages from the history database; none if it has no items there. */
export async function readHistory(file: string, threadId: string): Promise<Message[]> {
  const rows = await withDatabase(file, (db) => db.prepare("SELECT item_id AS id, created_at_ms AS at, item_json AS json FROM thread_items WHERE thread_id = ? ORDER BY rollout_ordinal").all(threadId));
  const transcript = new Transcript();
  for (const row of each(Row).parse(rows)) {
    const item = Item.safeParse(parsed(row.json)).data;
    if (item) addItem(transcript, item, row);
  }
  return transcript.messages;
}

function parsed(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** What an MCP tool or the app's own tool gave back, as text. */
const resultOf = (item: Item) => (item.error?.message ? item.error.message : outputText(item.result ?? item.contentItems.map((c) => c.text).join("\n")));

/** Each kind of item as a chat has it: the user's words, the agent's, or a call with what it gave back. */
type Add = (transcript: Transcript, item: Item, at: { id: string; at: number }) => void;
const call = (toolName: string, input: unknown, output: string, error: boolean): Add => (transcript, _item, { id, at }) => {
  transcript.call(id, at, { toolCallId: id, toolName, input });
  transcript.result(id, output, error);
};
const ITEMS: Record<string, Add> = {
  userMessage: (transcript, item, { id, at }) => {
    const said = item.content.filter((c) => c.type === undefined || c.type === "text").map((c) => c.text).join("\n").trim();
    if (said && !/^\s*(<|# AGENTS\.md instructions)/.test(said)) transcript.user(id, said, at);
  },
  agentMessage: (transcript, item, { id, at }) => {
    if (item.text.trim()) transcript.text(id, item.text, at);
  },
  commandExecution: (transcript, item, at) => call("shell", { command: unwrapShell(item.command) }, item.aggregatedOutput ?? "", failed(item) || (item.exitCode ?? 0) !== 0)(transcript, item, at),
  fileChange: (transcript, item, at) => {
    const files = item.changes.map((c) => c.path).filter(Boolean);
    call("apply_patch", { files: files.join(", ") }, failed(item) ? `The edit was ${item.status}.` : `Edited ${files.join(", ") || "files"}.`, failed(item))(transcript, item, at);
  },
  mcpToolCall: (transcript, item, at) => call(item.tool || "tool", item.arguments ?? {}, resultOf(item), failed(item) || !!item.error)(transcript, item, at),
  dynamicToolCall: (transcript, item, at) => call(item.tool || "tool", item.arguments ?? {}, resultOf(item), failed(item) || item.success === false)(transcript, item, at),
  webSearch: (transcript, item, at) => call("web_search", item.query ? { query: item.query } : {}, "Done.", false)(transcript, item, at),
};

/** Its thinking, its compactions, its subagents' activity and images aren't shown. */
function addItem(transcript: Transcript, item: Item, at: { id: string; at: number }): void {
  ITEMS[item.type]?.(transcript, item, at);
}
