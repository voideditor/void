import type { FileUIPart, UIMessage } from "ai";
import { inlineImage } from "../../shared/attachmentTypes";
import { fieldsOf } from "../../shared/messages";
import type { Message, ProjectSkill, Thread } from "../../shared/types";
import { cutByClosing, SAID_NO } from "../../shared/saidNo";
import { modelParts } from "../agent/loop";
import { NO_IMAGE } from "../agent/stream";
import type { AgentPrompt, PromptPart } from "./types";

/** What a coding agent's told (reply.ts, delivery.ts): the user's messages, as a prompt of its own, and what it may not know before them. */

/** Only the local copies made by attachments.ts. Never ask an agent to fetch a URL or reopen a local file. */
function imageOf(file: FileUIPart): PromptPart | null {
  const { mediaType, url } = file;
  if (!inlineImage(mediaType)) return null;
  const prefix = `data:${mediaType};base64,`;
  if (!url.startsWith(prefix) || url.length === prefix.length) return null;
  return { type: "image", mimeType: mediaType, data: url.slice(prefix.length) };
}

/** Keep an image in its place among the messages, joining adjacent text as in a text-only prompt. */
export function promptOf(parts: UIMessage["parts"]): AgentPrompt {
  const blocks: PromptPart[] = [];
  for (const part of parts) {
    if (part.type !== "file" && part.type !== "text") continue;
    const image = part.type === "file" && imageOf(part);
    if (image) {
      blocks.push(image);
      continue;
    }
    const text = part.type === "file" ? NO_IMAGE : part.text;
    if (!text) continue;
    const last = blocks.at(-1);
    if (last?.type === "text") last.text += "\n\n" + text;
    else blocks.push({ type: "text", text });
  }
  if (!blocks.length) return "";
  return blocks.length === 1 && blocks[0]?.type === "text" ? blocks[0].text : blocks;
}

type ReplyPart = UIMessage["parts"][number];

/** A plan's steps, a line each with how far it's got. */
function planSteps(input: unknown): string {
  const todos = typeof input === "object" && input !== null && "todos" in input && Array.isArray(input.todos) ? (input.todos as unknown[]) : [];
  return todos.flatMap((t) => (typeof t === "object" && t !== null && "content" in t && typeof t.content === "string" ? [`\n- ${t.content} (${"status" in t && typeof t.status === "string" ? t.status : "pending"})`] : [])).join("");
}

/** What became of a message (main/sendAnswer.ts SendEnd), whom it was for and how it began (two can go to one chat), for the agent that sent it: stopped as it went, it was never told. */
function sentWords({ input, output }: { input?: unknown; output?: unknown }): string | null {
  const { id, name, title = name, by, status, inboxId, note } = fieldsOf(output);
  if (typeof status !== "string") return null;
  const said = (value: unknown, as: (words: string) => string) => (typeof value === "string" && value ? [as(value)] : []);
  const to = [...said(by, (who) => `${who}’s`), ...said(title, (it) => `“${it}”`), ...(id === title ? [] : said(id, (it) => `(${it})`))].join(" ");
  const words = said(fieldsOf(input).message, (it) => it.replace(/\s+/g, " ").trim()).join("");
  const begins = words && `, “${words.slice(0, 80)}${words.length > 80 ? "…" : ""}”`;
  return `[send_message${to && ` to ${to}`}${begins}: ${status}${typeof inboxId === "string" ? `, inboxId ${inboxId}` : ""}]${typeof note === "string" ? ` ${note}` : ""}`;
}

/** Before what's sent now: each message its agent was sending as that cuts it off (`ends`: each call, and what it ended with). */
export function sendingAt(ends: { input: unknown; output: unknown }[]): UIMessage["parts"] {
  const text = ends.flatMap((end) => sentWords(end) ?? []).join("\n");
  return text ? [{ type: "text", text: `<cut-off-as-you-sent>\n${text}\n</cut-off-as-you-sent>` }] : [];
}

/** How much of what a call was given its agent's told, for one it was cut off in. */
const INPUT_SHOWN = 300;

/**
 * A part of a reply, as its agent's told of it: its words, or its tool call's name; the chat's latest plan (`plan`) with its
 * steps, so a conversation started afresh still has it (the user's call, Dec 23: "ai in new turn can see prior plan checklist").
 * A call Void's quit or crash cut off, what it was given too, and that it may have done it: never made again blindly.
 */
function replyWords(part: ReplyPart, plan?: ReplyPart): string[] {
  if (part.type === "text") return [part.text];
  if (!("toolCallId" in part)) return [];
  const sent = part.type === "tool-send_message" ? sentWords(part) : null;
  if (sent !== null) return [sent];
  const closed = part.state === "output-error" && cutByClosing(part.errorText) ? part.errorText : null;
  const cut = part.state === "input-available" ? SAID_NO.cutShort : closed;
  if (cut) {
    const given = JSON.stringify(part.input ?? {});
    return [`[${part.type === "dynamic-tool" ? part.toolName : part.type.replace(/^tool-/, "")} ${given.slice(0, INPUT_SHOWN)}${given.length > INPUT_SHOWN ? "…" : ""}: ${cut}]`];
  }
  return [`[${part.type.replace(/^tool-/, "")}]${part === plan && "input" in part ? planSteps(part.input) : ""}`];
}

/** The transcript quoted when starting afresh stays text-only. Don't send every old screenshot again. Whose it is, if it isn't the user's, in it (modelParts). */
export const wordsOf = (message: Message) =>
  modelParts(message, inlineImage)
    .flatMap((part) => {
      if (part.type === "file") return [NO_IMAGE];
      return part.type === "text" ? [part.text] : [];
    })
    .filter(Boolean)
    .join("\n\n");

/** How much of a reply cut off partway its next turn's told, its end. */
const CUT_OFF_SHOWN = 4000;

/**
 * Its last reply, cut off partway (stopped, or interrupted for the user's message), as the user saw it: an agent's own record
 * can lose what it had written as it was stopped (some agents' do), and it'd then answer as if it hadn't (the user's call, Dec 23:
 * "fix it at its core"). Told every agent alike, whatever its own record has.
 */
function cutOff(reply: Message | undefined, asked: string): UIMessage["parts"] {
  if (reply?.role !== "assistant" || reply.finished || reply.ranOut) return [];
  return cutOffAt((reply.parts ?? []).flatMap((p) => replyWords(p)).join("\n").trim() || reply.text.trim(), asked);
}

/** A reply cut off as it had said `words`, and what it was answering (`asked`), for an agent that can forget that too (types.ts `forgets`); neither, nothing to tell. */
export function cutOffAt(words: string, asked: string): UIMessage["parts"] {
  const about = [asked.trim() && `You'd been asked:\n${asked.trim().slice(0, CUT_OFF_SHOWN)}`, words.trim() && `What the user saw of it:\n${words.trim().slice(-CUT_OFF_SHOWN)}`].filter(Boolean);
  return about.length === 0 ? [] : [{ type: "text", text: `<your-reply-cut-off>\nYour last reply was cut off partway. ${about.join("\n\n")}\n</your-reply-cut-off>` }];
}

/**
 * Before what's sent now: what became of the calls its last reply waited on the user with as the app quit, once they'd answered
 * (main/keptAsks.ts): each run again with the answer, or (its own tool's) to be made again. Its program went with the quit, and
 * its record with it.
 */
export const answeredAt = (told: string[]): UIMessage["parts"] =>
  told.length === 0 ? [] : [{ type: "text", text: `<answered-after-restart>\nYou were waiting on the user when Void restarted. They've answered since, and your calls went on with what they said:\n${told.join("\n")}\n</answered-after-restart>` }];

/** Before what's sent now: what was sent as it worked, a message each, which it had but hadn't read (delivery.ts), and can lose as it's cut. */
export const unreadAt = (messages: UIMessage["parts"][]): UIMessage["parts"] =>
  messages.length === 0 ? [] : [{ type: "text", text: "<sent-while-you-worked>\nThis came while you were working, and you may not have read it yet:" }, ...messages.flat(), { type: "text", text: "</sent-while-you-worked>" }];

/** What a turn answers, in words: the messages since its last reply, a reply it goes on with aside. */
export function askedIn({ messages }: Pick<Thread, "messages">): string {
  const before = messages.at(-1)?.role === "assistant" ? messages.slice(0, -1) : messages;
  return before.slice(before.map((m) => m.role).lastIndexOf("assistant") + 1).map(wordsOf).filter(Boolean).join("\n\n");
}

const lastReplyIn = (thread: Thread) => thread.messages.map((m) => m.role).lastIndexOf("assistant");
/** The messages sent since the chat's last reply, and which of them its agent's conversation has already, by ID (Thread.agentSession). */
export const sinceReply = (thread: Thread) => thread.messages.slice(lastReplyIn(thread) + 1).filter((m) => m.role === "user");
export const hadOf = (thread: Thread) => sinceReply(thread).flatMap((m) => (thread.agentSession?.has?.includes(m.id) ? [m.id] : []));

/**
 * An agent's turn's prompt: the messages since its last reply; with a new conversation, the chat so far quoted before them. Going on
 * in one, never those it has already (hadOf): a turn stopped before its first words leaves no reply after them, and they'd go twice
 * (the user's report, Dec 26: "sometimes messages get double sent"). None left (Resume), it's told to go on.
 * `forgets`: its last reply cut off, it's told what that was answering too (types.ts). `told`: what became of the calls a quit left
 * asking, once they're answered (answeredAt).
 */
export function agentPrompt(thread: Thread, goingOn: boolean, { skills, forgets, told = [] }: { skills?: ProjectSkill[] | undefined; forgets?: true | undefined; told?: string[] } = {}): AgentPrompt {
  const lastReply = lastReplyIn(thread);
  const had = goingOn ? hadOf(thread) : [];
  const fresh = sinceReply(thread).filter((m) => !had.includes(m.id));
  // A resumed turn can also start a new CLI session.
  const now = [...answeredAt(told), ...(fresh.length === 0 ? [{ type: "text" as const, text: "Go on from where you stopped." }] : fresh.flatMap((m) => modelParts(m, inlineImage, skills)))];
  const before = thread.messages.slice(0, lastReply + 1);
  if (goingOn) return promptOf([...cutOff(thread.messages[lastReply], forgets ? askedIn({ messages: thread.messages.slice(0, lastReply) }) : ""), ...now]);
  if (before.length === 0) return promptOf(now);
  const plan = before.flatMap((m) => (m.role === "assistant" ? (m.parts ?? []) : [])).filter((p) => p.type === "tool-todo_write").at(-1);
  const said = before.map((m) => (m.role === "user" ? `User: ${wordsOf(m)}` : `You: ${(m.parts ?? []).flatMap((p) => replyWords(p, plan)).join("\n") || m.text}`));
  return promptOf([{ type: "text", text: `<conversation-so-far>\n${said.join("\n\n")}\n</conversation-so-far>` }, ...now]);
}
