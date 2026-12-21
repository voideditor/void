import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { userCall } from "../shared/spec";
import type { ChatHit } from "../shared/chatSearch";
import type { Message, Thread } from "../shared/types";
import { store } from "./data";
import type { Handlers } from "./ipc";
import { isThreadId } from "./store";

/** The chats ⌘K finds at most, and how much of a message its snippet shows before and after what it found. */
const MOST = 50;
const BEFORE = 40;
const AFTER = 120;

/** The searches made so far: one a newer has replaced stops at its next file. */
let searches = 0;

/**
 * ⌘K's search (docs/design.md, Search chats), with no index, as Claude Code's and Codex's: `chats`' files (the window's, by
 * their IDs: those on the boards of the team shown) read as it's made, the last changed first, for messages with every word
 * (in any case) in what the user typed or what the AI said, never a reply's tool calls or the app's own words. A file without
 * each word somewhere in it is passed over unparsed. Each chat's hit is its newest message with what was typed whole, else
 * with each word; those with it whole first, then the newest.
 */
export async function searchChats(query: string, chats: string[]): Promise<ChatHit[]> {
  const search = ++searches;
  const phrase = flat(query).toLowerCase();
  const words = [...new Set(phrase.split(" ").filter(Boolean))];
  if (words.length === 0) return [];
  // Each word as the file has it: JSON escapes a quote or a backslash.
  const inFile = words.map((word) => new RegExp(JSON.stringify(word).slice(1, -1).replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"), "i"));
  const dir = path.join(store.dir, "threads");
  const files = await Promise.all([...new Set(chats)].filter(isThreadId).map(async (id) => ({ file: path.join(dir, `${id}.json`), changed: (await stat(path.join(dir, `${id}.json`)).catch(() => null))?.mtimeMs ?? 0 })));
  const hits: (ChatHit & { whole: boolean })[] = [];
  for (const { file } of files.sort((a, b) => b.changed - a.changed)) {
    if (search !== searches) return [];
    if (hits.length >= MOST) break;
    const raw = await readFile(file, "utf8").catch(() => "");
    if (!inFile.every((word) => word.test(raw))) continue;
    const hit = hitIn(saved(raw), phrase, words);
    if (hit) hits.push(hit);
  }
  return hits.sort((a, b) => Number(b.whole) - Number(a.whole) || b.at - a.at).map(({ whole: _, ...hit }) => hit);
}

/** A thread file's chat; null if it can't be read. */
function saved(raw: string): Thread | null {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the app's own files, as it wrote them (store.ts readJson)
    return JSON.parse(raw) as Thread;
  } catch {
    return null;
  }
}

/** Its newest message with `phrase` whole, else with each of `words`. */
function hitIn(chat: Thread | null, phrase: string, words: string[]): (ChatHit & { whole: boolean }) | null {
  let found: { message: Message; words: string; at: number; whole: boolean } | null = null;
  for (const message of [...(chat?.messages ?? [])].reverse()) {
    const said = flat(wordsOf(message));
    const lower = said.toLowerCase();
    if (!said || !words.every((word) => lower.includes(word))) continue;
    const whole = lower.indexOf(phrase);
    found = { message, words: said, at: whole === -1 ? Math.min(...words.map((word) => lower.indexOf(word))) : whole, whole: whole !== -1 };
    if (found.whole) break;
  }
  if (!chat || !found) return null;
  const { message } = found;
  return { threadId: chat.id, messageId: message.id, role: message.role, snippet: snippet(found.words, found.at), at: message.createdAt, whole: found.whole };
}

/**
 * What the user typed (with the task's name typed with its first message) or what the AI said: none of a reply's tool calls
 * (Message.text has none), nothing another agent sent (its task's, another chat's), and nothing that's the app's: its own
 * messages, an agent's report or a command's output, a summary of a chat before, a fork's copy of its parent's.
 */
function wordsOf(message: Message): string {
  if (message.app || message.summary || message.inheritedFromFork || message.fromAgent || message.viaChat) return "";
  if (message.role === "assistant" || message.inboxId) return message.text;
  const call = userCall(message.text);
  const typed = call.name === "text" || call.name === "message" || call.name === "reply" ? call.text : "";
  return [message.title, typed].filter(Boolean).join("\n");
}

/** Its words on one line, a space between each. */
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** The words round what was found at `at`: whole words, "…" where they go on. */
function snippet(said: string, at: number): string {
  let from = Math.max(0, at - BEFORE);
  let to = Math.min(said.length, at + AFTER);
  if (from > 0) from = said.indexOf(" ", from) + 1 || from;
  if (from > at) from = at;
  if (to < said.length) to = Math.max(said.lastIndexOf(" ", to), at + 1);
  return `${from > 0 ? "…" : ""}${said.slice(from, to).trim()}${to < said.length ? "…" : ""}`;
}

export const searchHandlers: Pick<Handlers, "searchChats"> = {
  searchChats: (query, chats) => searchChats(query.slice(0, 500), chats.slice(0, 20_000)),
};
