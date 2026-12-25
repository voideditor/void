import type { DynamicToolUIPart, UIMessage } from "ai";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ImportProgress } from "../../shared/imports";
import type { AgentThread, Message, Thread } from "../../shared/types";
import { readAgentThread } from "../chats";
import { store } from "../data";
import { emit } from "../ipc";
import { readJson, writeJson } from "../store";

/**
 * Sessions brought over from other apps (docs/design.md, Your work), one after another behind the app: each chat read from its
 * app's records (chats/), kept as a session of its project here, its own (Just me), seen, its calls' input and output cut short (its
 * app keeps them whole), every reply ended (none to go on from). Going on with it in its own app's agent (Claude Code's, Codex's)
 * goes on from that conversation, where it ran in the folder it's in here; else its agent's told what was said (cli-agents/reply.ts).
 */

/** A call's input and output past these are cut: what's kept is for reading back, and a model's told only the words. */
const INPUT_MAX = 1000;
const OUTPUT_MAX = 300;
/**
 * How big a chat's kept here at most (its file's read whole as the app starts: main/store.ts): its newest messages whole, then
 * older ones' words alone (their calls gone), then none. A long one's earlier messages stay in its app.
 */
const BUDGET = 1_000_000;

/** A session to make: the chat, and where it goes. */
export interface Coming {
  chat: AgentThread;
  projectId: string;
  worktree: { path: string; label: string } | null;
  /** What it starts with, as a new chat would (shared/chatSettings.ts newSettings), and whose it is (origin.ts). */
  head: Partial<Thread>;
}

const cut = (value: string, max: number) => (value.length > max ? `${value.slice(0, max)}\n…` : value);
function cutAll(value: unknown, max: number): unknown {
  if (typeof value === "string") return cut(value, max);
  if (Array.isArray(value)) return value.map((v) => cutAll(v, max));
  return typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cutAll(v, max)])) : value;
}

function slimPart(part: UIMessage["parts"][number]): UIMessage["parts"][number] {
  if (part.type !== "dynamic-tool") return part;
  const call: DynamicToolUIPart = part;
  if (call.state === "output-error") return { ...call, input: cutAll(call.input, INPUT_MAX), errorText: cut(call.errorText, OUTPUT_MAX) };
  if (call.state === "output-available") return { ...call, input: cutAll(call.input, INPUT_MAX), output: cutAll(call.output, OUTPUT_MAX) };
  return call;
}

const sizeOf = (message: Message) => JSON.stringify(message).length;
/** A reply's words alone, its calls gone. */
const wordsOf = (message: Message): Message => ({ ...message, ...(message.parts && { parts: message.parts.filter((p) => p.type === "text") }) });

/** Its messages as kept here: ids of their own, calls cut short, every reply ended; within BUDGET, the newest kept most of. */
export function keptMessages(messages: Message[]): Message[] {
  const slim = messages.map((m): Message => ({ ...m, id: randomUUID(), ...(m.parts && { parts: m.parts.map(slimPart) }), ...(m.role === "assistant" && { finished: true as const }) }));
  let left = BUDGET;
  const kept: Message[] = [];
  for (const message of slim.reverse()) {
    const whole = sizeOf(message);
    const small = whole <= left ? message : wordsOf(message);
    const size = small === message ? whole : sizeOf(small);
    if (size > left) break;
    kept.push(small);
    left -= size;
  }
  return kept.reverse();
}

/** Its agent's tools were Void's own: one of Void's chats, run through Claude Code here (its log is in Claude Code's). */
const voidsOwn = (messages: Message[]) => messages.some((m) => m.parts?.some((p) => p.type === "dynamic-tool" && p.toolName.startsWith("mcp__void__")));

/** The agent that goes on with it from its own conversation, by its connection's ID here, where it ran in the folder it's in here. */
function agentSessionOf({ chat, worktree }: Coming): Thread["agentSession"] {
  if (worktree?.path !== chat.worktreePath) return undefined;
  if (chat.agent === "claude") return { agent: "claude-code", id: chat.id };
  return chat.agent === "codex" ? { agent: "codex", id: chat.id } : undefined;
}

/** Chats read and left in their apps (Void's own, or none of the user's words in them): not offered again. imports.json, in the app's folder. */
const passedFile = () => path.join(store.dir, "imports.json");
let passed: Promise<Set<string>> | null = null;
export const passedOver = (): Promise<Set<string>> =>
  (passed ??= readJson<{ passed?: unknown }>(passedFile()).then((saved) => new Set(Array.isArray(saved?.passed) ? saved.passed.filter((k): k is string => typeof k === "string") : []), () => new Set<string>()));
async function passOver(key: string): Promise<void> {
  const all = await passedOver();
  all.add(key);
  await writeJson(passedFile(), { passed: [...all] });
}

async function bringOver(coming: Coming): Promise<void> {
  const { chat, projectId, worktree, head } = coming;
  const read = await readAgentThread(chat.agent, chat.id);
  const messages = keptMessages(read);
  if (!messages.some((m) => m.role === "user" && !m.summary) || voidsOwn(read)) return passOver(keyOf(coming));
  const agentSession = agentSessionOf(coming);
  const thread: Thread = {
    ...head,
    id: randomUUID(),
    projectId,
    worktreePath: worktree?.path ?? null,
    worktreeLabel: worktree?.label ?? "",
    title: chat.title,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
    visibility: "private",
    seenAt: Date.now(),
    imported: { from: chat.agent, id: chat.id, cwd: chat.worktreePath },
    ...(agentSession && { agentSession }),
    messages,
  };
  await store.saveThread(thread);
}

let queue: Coming[] = [];
let working = false;
let progress: ImportProgress = { total: 0, done: 0, running: false };
const told = () => emit("imports:progress", progress);
export const importProgress = (): ImportProgress => progress;
const keyOf = ({ chat }: Coming) => `${chat.agent}:${chat.id}`;
/** Those coming, by their apps' IDs: not to be brought over again meanwhile. */
export const comingKeys = (): Set<string> => new Set(queue.map(keyOf));

/** The page told how it's going at most this often, and the state read again with what's come in. */
const TELL_MS = 1500;

/** Sessions to bring over, after those already coming; one at a time, behind the app. */
export function bringSessions(sessions: Coming[]): void {
  const coming = comingKeys();
  const added = sessions.filter((c) => !coming.has(keyOf(c)));
  if (added.length === 0) return;
  queue.push(...added);
  progress = working ? { ...progress, total: progress.total + added.length } : { total: added.length, done: 0, running: true };
  told();
  void work();
}

async function work(): Promise<void> {
  if (working) return;
  working = true;
  let toldAt = Date.now();
  for (let next = queue[0]; next; next = queue[0]) {
    const chat = next.chat;
    // One that can't be read now (its file gone, its database locked) is left in its app.
    await bringOver(next).catch((err: unknown) => console.error(`Couldn't bring over a ${chat.agent} chat:`, err));
    queue = queue.slice(1);
    progress = { ...progress, done: progress.done + 1 };
    if (Date.now() - toldAt >= TELL_MS) {
      toldAt = Date.now();
      // The state read again, its pull requests not (state.ts stateChanged): nothing of theirs changed.
      emit("state:changed");
      told();
    }
    // Room for the app between chats: reading one can take a while.
    await new Promise((go) => setImmediate(go));
  }
  working = false;
  progress = { ...progress, running: false };
  emit("state:changed");
  told();
}
