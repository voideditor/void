import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";
import { forAgent, itemless, userCall, weave, type Action } from "./spec";
import type { Question, Thread } from "./types";

/**
 * A spec's items and what's become of each, read from its chat (nothing here loads the ESM-only AI SDK, so main can use it).
 * queued: not started, or opened again (more about it, [undone n]); in_progress: the agent's on it; stopped: it was, and no
 * reply's going; done: the agent said so, or the user marked it; revoked: dropped, till taken back ([unrevoke n]). Apart from
 * that, what the agent put to the user about it waits on them (`awaiting`), done or not.
 */
export type ItemState = "queued" | "in_progress" | "stopped" | "done" | "revoked";

/** What the agent put to the user about an item (tell_user, show_widget, ask_user_options, ask_user_text, ask_user_env_var), or their words about it. */
export type Followup =
  | { kind: "note"; key: string; text: string }
  | { kind: "visual"; key: string; html: string }
  | { kind: "options"; key: string; questions: Question[] }
  | { kind: "ask"; key: string; what: string; message?: string }
  | { kind: "secret"; key: string; name: string }
  | { kind: "reply"; key: string; text: string };

export interface Item {
  key: string;
  /** null for a message from before every message was numbered. */
  id: number | null;
  text: string;
  state: ItemState;
  /** What's past, in order: all but what waits on the user. */
  followups: Followup[];
  awaiting: Followup[];
}

type ToolPart = ToolUIPart | DynamicToolUIPart;
type Fields = Readonly<Record<string, unknown>>;

const isTool = (part: UIMessage["parts"][number]): part is ToolPart => part.type.startsWith("tool-") || part.type === "dynamic-tool";

/** Tools as earlier versions named them. */
const RENAMED: Partial<Record<string, string>> = { ask_user: "ask_user_options", wait_for_user: "ask_user_text", request_env_var: "ask_user_env_var" };
const toolName = (part: ToolPart): string => {
  const name = part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length);
  return RENAMED[name] ?? name;
};

/** A tool call's input or output, which the model wrote: each field unknown until it's checked. */
export const fieldsOf = (value: unknown): Fields => (typeof value === "object" && value !== null ? { ...value } : {});
const isQuestions = (value: unknown): value is Question[] => Array.isArray(value);

export function toldText(part: ToolPart): string | null {
  if (toolName(part) !== "tell_user" || part.state === "input-streaming") return null;
  const { text } = fieldsOf(part.input);
  return typeof text === "string" && text.trim() ? text : null;
}

/** An item's line: waiting on the user (its secret asked for, `asking`, too) over done; else in progress while a reply's going, paused while none is. */
export function shownState(item: Item, replying: boolean, asking = false): "revoked" | "awaiting" | "done" | "in_progress" | "paused" {
  if (item.state === "revoked") return "revoked";
  if (asking || item.awaiting.length > 0) return "awaiting";
  if (item.state === "done") return "done";
  return replying ? "in_progress" : "paused";
}

/** What the agent only showed the user (told them, or drew), which holds nothing up. */
const shown = (followup: Followup) => followup.kind === "note" || followup.kind === "visual";

/** Work left for the agent: not done or dropped, nor waiting on the user's answer. */
export const open = (item: Item) => item.state !== "done" && item.state !== "revoked" && !item.awaiting.some((followup) => !shown(followup));

/** The newest reply was cut short (not `finished`), or something for the agent's come since with no reply. */
export function interrupted(messages: Thread["messages"]): boolean {
  const last = messages.map((m) => m.role).lastIndexOf("assistant");
  return !messages[last]?.finished || messages.slice(last + 1).some((m) => m.role === "user" && forAgent(userCall(m.text)));
}

export function savedLog(messages: Thread["messages"]): UIMessage[] {
  return messages.map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }], ...(m.title ? { metadata: { title: m.title } } : {}) }));
}

/** The chat as saved, with the reply going (`live`, unless it's saved already) where it took in the messages added as it ran. */
export function logOf(thread: Thread, live: UIMessage | null): UIMessage[] {
  const saved = savedLog(thread.messages);
  // Where it began, and whether it goes on from the message before (a retry of a reply cut off).
  const { from, resumes } = fieldsOf(live?.metadata);
  if (!live || typeof from !== "number") return saved;
  const start = resumes === true ? from - 1 : from;
  if (saved.some((m, i) => (m.id === live.id && !(resumes === true && i === start)) || m.id.startsWith(`${live.id}-`))) return saved;
  const woven = weave(saved.slice(from), live.parts).map((piece, i): UIMessage => ("user" in piece ? piece.user : { id: `${live.id}-${i}`, role: "assistant", parts: piece.parts }));
  return [...saved.slice(0, start), ...woven];
}

/** Moves what waits on the user about an item (what `which` picks, else all of it) to what's past. */
function settle(item: Item, which: (followup: Followup) => boolean = () => true): void {
  item.followups.push(...item.awaiting.filter(which));
  item.awaiting = item.awaiting.filter((followup) => !which(followup));
}

/** More from the user about an item: a reply to what waits on them (answers shown without their questions), or more for it. */
function said(item: Item, key: string, text: string): void {
  const asked = item.awaiting.flatMap((f) => (f.kind === "options" ? f.questions.map((q) => `${q.question} `) : []));
  const reply = text.split("\n").map((line) => line.slice(asked.find((q) => line.startsWith(q))?.length ?? 0)).join("\n");
  settle(item);
  if (reply) item.followups.push({ kind: "reply", key, text: reply });
  item.state = "queued";
}

function act(item: Item, action: Action, before: Map<Item, ItemState>): void {
  if (item.state === "revoked") {
    if (action === "unrevoke") item.state = before.get(item) ?? "queued";
    return;
  }
  switch (action) {
    case "revoke":
      before.set(item, item.state);
      item.state = "revoked";
      settle(item);
      break;
    case "undone":
      if (item.state === "done") item.state = "queued";
      break;
    case "done":
      // What the agent showed them, seen; what it asked them still waits for their answer.
      item.state = "done";
      settle(item, shown);
      break;
    case "unrevoke":
      break;
  }
}

/** What each of the agent's tool calls does to the item it's about. */
const TOOLS: Partial<Record<string, (item: Item, part: ToolPart, input: Fields) => void>> = {
  item_status: (item, _part, { status }) => {
    // As an earlier version had them too: working, and irrelevant (done with).
    if (status === "in_progress" || status === "working") item.state = "in_progress";
    else if (status === "done" || status === "irrelevant") item.state = "done";
  },
  tell_user: (item, part) => {
    const text = toldText(part);
    if (text) item.awaiting.push({ kind: "note", key: part.toolCallId, text });
  },
  show_widget: (item, part, { html }) => {
    if (part.state !== "output-error" && typeof html === "string" && html.trim()) item.awaiting.push({ kind: "visual", key: part.toolCallId, html });
  },
  ask_user_options: (item, part, input) => {
    if (part.state === "output-error" || !isQuestions(input.questions)) return;
    // Asked in a chat, not a spec, they wait in a card of their own below the items; answered there, nothing waits under an item.
    const answers = part.state === "output-available" ? fieldsOf(part.output).answers : undefined;
    if ((typeof input.id !== "number" && part.state === "input-available") || (typeof answers === "object" && answers !== null)) return;
    item.awaiting.push({ kind: "options", key: part.toolCallId, questions: input.questions });
  },
  ask_user_text: (item, part, { awaiting, message }) => {
    if (part.state === "output-error" || typeof awaiting !== "string") return;
    item.awaiting.push({ kind: "ask", key: part.toolCallId, what: awaiting, ...(typeof message === "string" && message.trim() !== "" && { message }) });
  },
  ask_user_env_var: (item, part, { name }) => {
    if ((part.state === "output-available" || part.state === "output-error") && typeof name === "string") item.followups.push({ kind: "secret", key: part.toolCallId, name });
  },
};

/** How an earlier version went on with an item. */
const RESUMED = "Go on with this, from where you stopped:\n\n";
const textOf = (m: UIMessage) => m.parts.map((part) => (part.type === "text" ? part.text : "")).join("");

/** The spec's items, from the chat: each first "[text n] …", and what the user's calls and the agent's tools did with it since. */
export function specOf(log: UIMessage[], replying: boolean): Item[] {
  const items: Item[] = [];
  const byId = new Map<number, Item>();
  const before = new Map<Item, ItemState>();
  // From before every message was numbered: the newest with no number, which "[response] …" is about; the one the agent's
  // replying to; and those sent since the last reply, which the next reads all of.
  let unnumbered: Item | null = null;
  let answering: Item | null = null;
  let unread: Item[] = [];

  const userSaid = (m: UIMessage) => {
    const text = textOf(m);
    const call = userCall(text);
    if (call.name === "message") {
      // Pausing or resuming an item, from when items could be: nothing now.
      if (/^\[(?:pause|resume) \d+\]$/.test(text.trim())) return;
      // The chat went on past those with no number before it: none waits on the user any more.
      for (const item of items) {
        if (item.id !== null || item.awaiting.length === 0) continue;
        settle(item);
        item.state = "done";
      }
      const resumed = text.startsWith(RESUMED) ? items.filter((i) => i.id === null && i.text === text.slice(RESUMED.length)).at(-1) : undefined;
      const item: Item = resumed ?? { key: m.id, id: null, text: call.text, state: "stopped", followups: [], awaiting: [] };
      item.state = "stopped";
      if (!resumed) items.push(item);
      unread.push((answering = unnumbered = item));
      return;
    }
    if (call.name === "reply") {
      if (!unnumbered) return;
      said(unnumbered, m.id, call.text);
      unread.push((answering = unnumbered));
      return;
    }
    answering = null;
    // Going on from where it was stopped: the agent says what it's on again. A branch's agent's report: no item of the user's.
    if (itemless(call)) return;
    const item = byId.get(call.id);
    if (call.name !== "text") {
      if (item) act(item, call.name, before);
    } else if (item) said(item, m.id, call.text);
    else {
      const made: Item = { key: m.id, id: call.id, text: call.text, state: "queued", followups: [], awaiting: [] };
      items.push(made);
      byId.set(call.id, made);
    }
  };

  const agentDid = (m: UIMessage) => {
    for (const part of m.parts) {
      if (!isTool(part) || part.state === "input-streaming") continue;
      const input = fieldsOf(part.input);
      // By its number; with none, in a reply to a message with no number, that message.
      const item = typeof input.id === "number" ? byId.get(input.id) : answering;
      if (item && item.state !== "revoked") TOOLS[toolName(part)]?.(item, part, input);
    }
    // Messages with no number, once replied to: done with, unless they wait on the user.
    for (const item of answering ? [...unread, answering] : unread) if (item.awaiting.length === 0) item.state = "done";
    unread = [];
  };

  for (const m of log) (m.role === "user" ? userSaid : agentDid)(m);
  if (!replying) for (const item of items) if (item.state === "in_progress") item.state = "stopped";
  return items;
}
