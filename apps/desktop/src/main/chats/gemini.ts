import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";
import type { AgentThread } from "../../shared/types";
import { each, gone, list, oneLine, opt, outputText, owner, parseJson, str, Transcript, type AgentSource } from "./shared";

const Part = z.object({ text: str });
/** What a message says, as Gemini keeps it: text, a part, or parts. */
const Content = z.union([z.string(), z.array(z.unknown()).transform((parts) => parts.map((p) => Part.safeParse(p).data?.text ?? "").join("")), Part.transform((p) => p.text)]).catch("");
const ToolCall = z.object({ id: opt(z.string()), name: str, args: opt(z.unknown()), result: opt(z.unknown()), status: str, displayName: opt(z.string()) });
const Said = z.object({ id: opt(z.string()), timestamp: str, type: str, content: Content, toolCalls: each(ToolCall) });
const Chat = z.object({ sessionId: opt(z.string()), startTime: str, lastUpdated: str, summary: opt(z.string()), messages: each(Said) });
type Chat = z.infer<typeof Chat>;

/** Gemini CLI: a file per chat, in ~/.gemini/tmp/<the folder's SHA-256>/chats (or a folder named for it, its path in .project_root). */
const tmp = () => path.join(homedir(), ".gemini", "tmp");
const hashOf = (folder: string) => createHash("sha256").update(folder).digest("hex");

const files = new Map<string, string>();
const loaded = new Map<string, { mtimeMs: number; chat: Chat | null }>();

export const gemini: AgentSource = {
  async find(worktrees) {
    const found = await Promise.all(worktrees.map((w) => chatsIn(path.join(tmp(), hashOf(w)), w, 0)));
    return found.flat().map((t) => ({ ...t, worktreePath: owner(t.worktreePath, worktrees) ?? t.worktreePath }));
  },

  async everywhere({ since, skip, known }) {
    const byHash = new Map(known.map((folder) => [hashOf(folder), folder]));
    const found: AgentThread[] = [];
    for (const name of await list(tmp())) {
      const dir = path.join(tmp(), name);
      const folder = byHash.get(name) ?? (await readFile(path.join(dir, ".project_root"), "utf8").then((p) => p.trim(), () => null));
      if (folder && path.isAbsolute(folder) && !skip(folder)) found.push(...(await chatsIn(dir, folder, since)));
    }
    return found;
  },

  async read(id) {
    const file = files.get(id);
    const chat = file && (await load(file));
    if (!chat) throw gone();
    const transcript = new Transcript();
    chat.messages.forEach((said, i) => addSaid(transcript, said, said.id ?? String(i)));
    return transcript.messages;
  },
};

/** A folder's chats, written to since `since`: those with something the user typed. */
async function chatsIn(dir: string, folder: string, since: number): Promise<AgentThread[]> {
  const found: AgentThread[] = [];
  const chats = path.join(dir, "chats");
  for (const name of (await list(chats)).filter((n) => n.endsWith(".json"))) {
    const file = path.join(chats, name);
    const chat = await load(file, since);
    const asked = chat?.messages.find((m) => m.type === "user" && m.content.trim());
    if (!chat || !asked) continue;
    const id = chat.sessionId ?? name.replace(/\.json$/, "");
    files.set(id, file);
    const updatedAt = Date.parse(chat.lastUpdated) || Date.parse(asked.timestamp) || 0;
    found.push({ id, agent: "gemini", worktreePath: folder, title: oneLine(chat.summary || asked.content), createdAt: Date.parse(chat.startTime) || updatedAt, updatedAt });
  }
  return found;
}

/** A chat's file, read again only once it's changed; null if it isn't one, or (`since`) it hasn't changed since then. */
async function load(file: string, since = 0): Promise<Chat | null> {
  const mtimeMs = await stat(file).then((s) => s.mtimeMs, () => null);
  if (mtimeMs === null || mtimeMs < since) return null;
  const kept = loaded.get(file);
  if (kept?.mtimeMs === mtimeMs) return kept.chat;
  const chat = Chat.safeParse(parseJson(await readFile(file, "utf8").catch(() => ""))).data ?? null;
  loaded.set(file, { mtimeMs, chat });
  return chat;
}

/** The user's words; Gemini's, and its tool calls with what they gave back; not the CLI's own notes (info, warnings, errors). */
function addSaid(transcript: Transcript, said: z.infer<typeof Said>, id: string): void {
  const at = Date.parse(said.timestamp) || 0;
  if (said.type === "user") {
    if (said.content.trim()) transcript.user(id, said.content.trim(), at);
    return;
  }
  if (said.type !== "gemini") return;
  if (said.content.trim()) transcript.text(id, said.content, at);
  said.toolCalls.forEach((call, i) => {
    const toolCallId = call.id ?? `${id}:${i}`;
    transcript.call(id, at, { toolCallId, toolName: call.name || "tool", input: call.args ?? {}, title: call.displayName });
    if (call.result !== undefined) transcript.result(toolCallId, outputText(call.result), call.status === "error" || call.status === "cancelled");
  });
}
