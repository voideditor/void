import type { DynamicToolUIPart, FileUIPart, ToolUIPart, UIMessage } from "ai";
import { SAYS, reportedAs } from "./reports";
import { saidNo } from "./saidNo";
import { forAgent, itemless, userCall, weave, type Action } from "./spec";
import { answersTaken, replyTaken, type Question, type RequestAnswer, type Thread, type UserRequest } from "./types";

/**
 * A spec's items and what's become of each, read from its chat (nothing here loads the ESM-only AI SDK, so main can use it).
 * queued: not started, or opened again (more about it, [undone n]); in_progress: the agent's on it; stopped: it was, and no
 * reply's going; done: the agent said so, or ended its turn with it open and with no agent of its (a greeting answered with a
 * note alone), or (an earlier version's) the user marked it; revoked: dropped, till taken back
 * ([unrevoke n]), as an earlier version let the user. Apart from that, what the agent asked the user about it waits on them
 * (`awaiting`), done or not.
 */
export type ItemState = "queued" | "in_progress" | "stopped" | "done" | "revoked";

/**
 * What the agent put to the user about an item (tell_user, show_widget, ask_user_options, ask_user_text, ask_user_env_var), or
 * their words about it. Only what it asks (options, ask) waits on them: a note or a visual is past as it's shown.
 */
export type Followup =
  | { kind: "note"; key: string; text: string }
  | { kind: "visual"; key: string; html: string }
  | { kind: "options"; key: string; questions: Question[]; layout?: "actions" | undefined }
  | { kind: "ask"; key: string; what: string; message?: string }
  | { kind: "secret"; key: string; name: string }
  | { kind: "reply"; key: string; text: string; answers?: string[] };

export interface Item {
  key: string;
  /** null for a message from before every message was numbered. */
  id: number | null;
  text: string;
  state: ItemState;
  /** What's past, in order: all but what waits on the user. */
  followups: Followup[];
  /** What the agent asked them about it that waits for their answer, in order. */
  awaiting: Followup[];
  /** Sent with its message: over it, as in Chat view (FileCards). */
  files: FileUIPart[];
  /**
   * The agent it's with (its chat's ID): handed to it (start_agent's, start_background_agent's or message_agent's items; the
   * newest's), its report or its line (stopped, archived, deleted) not in the chat yet.
   */
  agent: string | null;
}

/** A message's files, as sent. */
const filesOf = (m: UIMessage): FileUIPart[] => m.parts.filter((part): part is FileUIPart => part.type === "file");

type ToolPart = ToolUIPart | DynamicToolUIPart;
export type Fields = Readonly<Record<string, unknown>>;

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
const isNumbers = (value: unknown): value is number[] => Array.isArray(value) && value.every((n) => typeof n === "number");

export function toldText(part: ToolPart): string | null {
  if (toolName(part) !== "tell_user" || part.state === "input-streaming") return null;
  const { text } = fieldsOf(part.input);
  return typeof text === "string" && text.trim() ? text : null;
}

/**
 * Chat questions store the user's answers by question; a chat's text question (ask_user_text) its reply, by its few words.
 * Earlier versions recorded a skip as a tool error.
 */
export function questionResult(part: ToolPart): "skipped" | Fields | null {
  const name = toolName(part);
  const commandReply = name === "bash" && part.state === "output-available" && fieldsOf(part.output).ran === false;
  if (!commandReply && name !== "ask_user_options" && name !== "ask_user_text") return null;
  if (part.state === "output-error" && saidNo(part.errorText) === "Skipped") return "skipped";
  if (part.state !== "output-available") return null;
  const { skipped, answers, answer } = fieldsOf(part.output);
  if (skipped === true) return "skipped";
  if (name === "ask_user_text") {
    const { awaiting } = fieldsOf(part.input);
    return typeof answer === "string" && typeof awaiting === "string" ? { [awaiting]: answer } : null;
  }
  return typeof answers === "object" && answers !== null ? fieldsOf(answers) : null;
}

/**
 * What a question's call returns once it's answered (agent/user.ts), its answer as it's taken (questions.ts): the answers by
 * question, or the reply in their own words; with none, skipped. Null for another request (a tool call to allow, a secret).
 */
export function answeredAs(request: UserRequest, answer: RequestAnswer): Fields | null {
  if (request.kind === "questions") {
    const answers = answersTaken(request.questions, answer);
    return answers ? { answers } : { skipped: true };
  }
  if (request.kind !== "text") return null;
  const reply = replyTaken(answer);
  return reply === null ? { skipped: true } : { answer: reply };
}

/**
 * The chat with each call waiting on a question answered here (`given`: what it'll return, answeredAs, by its ID) returned
 * so: what it was answered (questionResult) shows from the frame its question goes, never its call's line, still waiting, a
 * frame after, till its result's back.
 */
export function withAnswers(messages: UIMessage[], given: ReadonlyMap<string, Fields>): UIMessage[] {
  if (given.size === 0) return messages;
  const answered = (part: UIMessage["parts"][number]): UIMessage["parts"][number] => {
    if (!isTool(part) || part.state !== "input-available") return part;
    const output = given.get(part.toolCallId);
    return output ? { ...part, state: "output-available", output } : part;
  };
  return messages.map((m) => {
    const parts = m.parts.map(answered);
    return parts.some((part, i) => part !== m.parts[i]) ? { ...m, parts } : m;
  });
}

/** A chat's text question (ask_user_text naming no item): on its card while it waits, then its answer; never a line of its own. */
export const chatAsk = (call: ToolPart): boolean => toolName(call) === "ask_user_text" && typeof fieldsOf(call.input).id !== "number";

/** A chat's text prompt never put to the user: they'd written since, without seeing it (agent/user.ts). Nothing to show or answer. */
export const unasked = (call: ToolPart): boolean => toolName(call) === "ask_user_text" && call.state === "output-available" && fieldsOf(call.output).shown === false;

/**
 * An earlier version's chat text prompt, which ended its reply: answered by the next message (a chat's now waits for its answer,
 * questionResult). Spec prompts name the item they belong to instead.
 */
export function textPrompt(call: ToolPart): string | null {
  if (call.state !== "output-available" || toolName(call) !== "ask_user_text" || unasked(call) || questionResult(call)) return null;
  const { awaiting, id } = fieldsOf(call.input);
  return typeof awaiting === "string" && typeof id !== "number" ? awaiting : null;
}

/** What a chat's last reply ended waiting on the user for: its call, and its few words. */
export function waitingFor(log: UIMessage[]): { key: string; what: string } | null {
  const last = log.at(-1);
  if (last?.role !== "assistant") return null;
  const call = last.parts.filter(isTool).filter((part) => toolName(part) === "ask_user_text").at(-1);
  const what = call && textPrompt(call);
  return call && what ? { key: call.toolCallId, what } : null;
}

/** How a spec's chat stands, for its messages' marks (shownState). */
export interface Standing {
  /** A reply's going. */
  replying: boolean;
  /** The agents it handed messages to (Item.agent) that are at work: replying, or owing it a report (AppState.owing). */
  working?: { has: (agent: string) => boolean };
}

/**
 * A message's state as Spec view marks it: waiting on the user (its secret asked for, `asking`, too) over done (as the agent
 * marked it, or as a turn it ended left it: specOf); else in progress while a reply's going, or while the agent it's with is at
 * work (its turn going, or its report held); else paused: cut short (stopped, failed, out of steps), or not replied to yet.
 */
export function shownState(item: Item, { replying, working }: Standing, asking = false): "revoked" | "awaiting" | "done" | "in_progress" | "paused" {
  if (item.state === "revoked") return "revoked";
  if (asking || item.awaiting.length > 0) return "awaiting";
  if (item.state === "done") return "done";
  return replying || (item.agent !== null && working?.has(item.agent) === true) ? "in_progress" : "paused";
}

/** Work left for the agent: not done or dropped, nor waiting on the user's answer. */
export const open = (item: Item) => item.state !== "done" && item.state !== "revoked" && item.awaiting.length === 0;

/** The newest reply was cut short (not `finished`), or something for the agent's come since with no reply. */
export function interrupted(messages: Thread["messages"]): boolean {
  const last = messages.map((m) => m.role).lastIndexOf("assistant");
  return !messages[last]?.finished || messages.slice(last + 1).some((m) => m.role === "user" && forAgent(userCall(m.text)));
}

/**
 * The chat as saved, as the AI SDK has a chat: a task's name typed with its first message, a reply its agent ended (`finished`),
 * and a message sent while a reply went (`steered`), in its metadata.
 */
export function savedLog(messages: Thread["messages"]): UIMessage[] {
  return messages.map((m) => {
    const metadata = {
      ...(m.title && { title: m.title }), ...(m.finished && { finished: true }), ...(m.app && { app: true }), ...(m.steered && { steered: true }),
      ...(m.fromAgent && { fromAgent: m.fromAgent }), ...(m.sender && { sender: m.sender }), ...(m.inboxId && { inboxId: m.inboxId }), ...(m.viaChat && { viaChat: m.viaChat }),
    };
    return { id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }], ...(Object.keys(metadata).length > 0 && { metadata }) };
  });
}

/** A teammate is named in either view. On a shared task opened remotely, name the host too. */
export function senderLabel(message: UIMessage, remote: boolean): string | undefined {
  const { sender, inboxId, app, viaChat } = fieldsOf(message.metadata);
  const { name } = fieldsOf(sender);
  if (viaChat === true) return typeof name === "string" ? name : undefined;
  if (app === true) return remote ? "Void" : undefined;
  if (typeof name === "string" && (remote || inboxId)) return name;
  return inboxId ? "Teammate" : undefined;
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

/** Moves what waits on the user about an item to what's past. */
function settle(item: Item): void {
  item.followups.push(...item.awaiting);
  item.awaiting = [];
}

/** The card prefixes each answer with its question. Newlines inside an answer belong to it until the next prefix. */
function optionAnswers(item: Item, text: string): string[] | undefined {
  const prefixes = item.awaiting.flatMap((f) => f.kind === "options" ? f.questions.map((q) => `${q.question} `) : []);
  const answers: string[] = [];
  for (const line of text.split("\n")) {
    const prefix = prefixes[answers.length];
    if (prefix && line.startsWith(prefix)) answers.push(line.slice(prefix.length));
    else if (answers.length) answers[answers.length - 1] += "\n" + line;
    else return;
  }
  return answers;
}

/** More from the user about an item: their answer to what waits on them (without its questions), or more for it. */
function said(item: Item, key: string, text: string): void {
  const answers = optionAnswers(item, text);
  const reply = answers?.join("\n") ?? text;
  settle(item);
  if (reply) item.followups.push({ kind: "reply", key, text: reply, ...(answers && { answers }) });
  item.state = "queued";
}

/** What an earlier version let the user do with an item: drop it or mark it done, and take either back. */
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
      // What the agent asked them still waits for their answer.
      item.state = "done";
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
  // What it tells them, or draws, waits on no one: it's what it says about the item.
  tell_user: (item, part) => {
    const text = toldText(part);
    if (text) item.followups.push({ kind: "note", key: part.toolCallId, text });
  },
  show_widget: (item, part, { html }) => {
    if (part.state !== "output-error" && typeof html === "string" && html.trim()) item.followups.push({ kind: "visual", key: part.toolCallId, html });
  },
  ask_user_options: (item, part, input) => {
    if (part.state === "output-error" || !isQuestions(input.questions)) return;
    // Asked in a chat, not a spec, they wait as a request of their own (Asks); answered there, nothing waits under an item.
    if ((typeof input.id !== "number" && part.state === "input-available") || questionResult(part)) return;
    item.awaiting.push({ kind: "options", key: part.toolCallId, questions: input.questions, ...(input.layout === "actions" && { layout: input.layout }) });
  },
  ask_user_text: (item, part, { awaiting, message }) => {
    if (part.state === "output-error" || typeof awaiting !== "string") return;
    // Asked in a chat, it waits as a request of its own (Asks), as questions do; answered, skipped or never asked, nothing waits.
    if ((chatAsk(part) && part.state === "input-available") || questionResult(part) || unasked(part)) return;
    item.awaiting.push({ kind: "ask", key: part.toolCallId, what: awaiting, ...(typeof message === "string" && message.trim() !== "" && { message }) });
  },
  ask_user_env_var: (item, part, { name }) => {
    if ((part.state === "output-available" || part.state === "output-error") && typeof name === "string") item.followups.push({ kind: "secret", key: part.toolCallId, name });
  },
};

/** The calls that hand an agent spec items (their input's `items`), the agent by their output's `id`: its chat's. */
const HANDING: ReadonlySet<string> = new Set(["start_agent", "start_background_agent", "message_agent"]);

/** Each item a call hands an agent, its agent's from then (the newest hand-off's). */
function handOff(part: ToolPart, { items }: Fields, byId: ReadonlyMap<number, Item>): void {
  if (!HANDING.has(toolName(part)) || part.state !== "output-available" || !isNumbers(items)) return;
  const { id } = fieldsOf(part.output);
  if (typeof id !== "string") return;
  for (const n of items) {
    const item = byId.get(n);
    if (item) item.agent = id;
  }
}

/** Whose an agent's report or line is: an agent's by its chat's link, a background agent's by its ID (agent/agents.ts whose). */
function reportedAgent(text: string): string | null {
  return /\]\(void-desktop:\/\/chat\/([\w-]+)\)/.exec(text)?.[1] ?? /^- Id: ([\w-]+)$/m.exec(text)?.[1] ?? null;
}

/** How an earlier version went on with an item. */
const RESUMED = "Go on with this, from where you stopped:\n\n";
const textOf = (m: UIMessage) => m.parts.map((part) => (part.type === "text" ? part.text : "")).join("");

/** Remote Specs carry only display text and item state. They never need to replay a tool call. */
function sharedUpdate(part: Fields, key: string, byId: Map<number, Item>, answering: Item | null) {
  const item = typeof part.voidItem === "number" ? byId.get(part.voidItem) : answering;
  if (!item || item.state === "revoked" || typeof part.text !== "string") return;
  switch (part.voidDisplay) {
    case "working": item.state = "in_progress"; break;
    case "done": item.state = "done"; break;
    case "note": item.followups.push({ kind: "note", key, text: part.text }); break;
    case "question": item.awaiting.push({ kind: "ask", key, what: part.text }); break;
  }
}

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
      const item: Item = resumed ?? { key: m.id, id: null, text: call.text, state: "stopped", followups: [], awaiting: [], files: filesOf(m), agent: null };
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
    // Going on from where it was stopped: the agent says what it's on again. An agent's report: no item of the user's.
    if (itemless(call)) {
      reported(call);
      return;
    }
    const item = byId.get(call.id);
    if (call.name !== "text") {
      if (item) act(item, call.name, before);
    } else if (item) said(item, m.id, call.text);
    else {
      const made: Item = { key: m.id, id: call.id, text: call.text, state: "queued", followups: [], awaiting: [], files: filesOf(m), agent: null };
      items.push(made);
      byId.set(call.id, made);
    }
  };

  // An agent's report, or its line (stopped, archived, deleted): what it had is with it no more (not its message as it works).
  const reported = (call: ReturnType<typeof userCall>) => {
    if (call.name !== "report" || reportedAs(call.text.split("\n", 1)[0] ?? "").ended === SAYS) return;
    const agent = reportedAgent(call.text);
    for (const item of items) if (agent !== null && item.agent === agent) item.agent = null;
  };

  const endTurn = () => {
    for (const item of items) if (open(item) && item.agent === null) item.state = "done";
  };
  const agentDid = (m: UIMessage) => {
    for (const [index, part] of m.parts.entries()) {
      if ("voidDisplay" in part) sharedUpdate(fieldsOf(part), m.id + "-" + index, byId, answering);
      if (!isTool(part) || part.state === "input-streaming") continue;
      const input = fieldsOf(part.input);
      handOff(part, input, byId);
      // By its number; with none, in a reply to a message with no number, that message.
      const item = typeof input.id === "number" ? byId.get(input.id) : answering;
      if (item && item.state !== "revoked") TOOLS[toolName(part)]?.(item, part, input);
    }
    // Messages with no number, once replied to: done with, unless they wait on the user.
    for (const item of answering ? [...unread, answering] : unread) if (item.awaiting.length === 0) item.state = "done";
    unread = [];
    // Its turn ended as its agent ended it: every message left open is done with (each turn ends with each done, waiting on
    // the user, or handed off), but one with an agent still.
    if (fieldsOf(m.metadata).finished === true) endTurn();
  };

  for (const m of log) {
    if (fieldsOf(m.metadata).fromAgent) continue; // Neither a Spec item nor a command, whatever the text.
    (m.role === "user" ? userSaid : agentDid)(m);
  }
  if (!replying) for (const item of items) if (item.state === "in_progress") item.state = "stopped";
  return items;
}
