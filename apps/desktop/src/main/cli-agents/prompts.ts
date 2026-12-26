import type { FileUIPart, UIMessage } from "ai";
import { inlineImage } from "../../shared/attachmentTypes";
import type { Message, ProjectSkill, Thread } from "../../shared/types";
import { modelParts } from "../agent/loop";
import { NO_IMAGE } from "../agent/stream";
import { asText } from "../json";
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

/**
 * A part of a reply, as its agent's told of it: its words, or its tool call's name; the chat's latest plan (`plan`) with its
 * steps, so a conversation started afresh still has it (the user's call, Dec 23: "ai in new turn can see prior plan checklist").
 */
function replyWords(part: ReplyPart, plan?: ReplyPart): string[] {
  if (part.type === "text") return [part.text];
  return "toolCallId" in part ? [`[${part.type.replace(/^tool-/, "")}]${part === plan && "input" in part ? planSteps(part.input) : ""}`] : [];
}

/** The transcript quoted when starting afresh stays text-only. Don't send every old screenshot again. */
const wordsOf = (message: Message) =>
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
function cutOff(reply: Message | undefined): UIMessage["parts"] {
  if (reply?.role !== "assistant" || reply.finished || reply.ranOut) return [];
  return cutOffAt((reply.parts ?? []).flatMap((p) => replyWords(p)).join("\n").trim() || reply.text.trim());
}

/** A reply cut off as it had said `words`; none, nothing to tell. */
export const cutOffAt = (words: string): UIMessage["parts"] =>
  words.trim() ? [{ type: "text", text: `<your-reply-cut-off>\nYour last reply was cut off partway. What the user saw of it:\n${words.trim().slice(-CUT_OFF_SHOWN)}\n</your-reply-cut-off>` }] : [];

/** A call it's made, as it's told of it: its tool, what that was given, and what it gave. */
export type MadeCall = { name: string; input: unknown; gave: string };

/** How much of its last calls it's told: of what one was given, and of what they gave, its end, between them. */
const GIVEN_TOLD = 300;
const GAVE_TOLD = 6000;

/** What a tool gave can say anything, a page it read above all: told as JSON, which nothing in it ends, nor the tag it's in. */
const asData = (value: unknown) => JSON.stringify(value).replaceAll("</", "<\\/");

/**
 * Before what the user sent as it worked, for an agent that takes a message only by its turn being ended between its calls for that
 * (delivery.ts): that it wasn't stopped, or it leaves off what it was doing; and what its last calls gave, which its own record can be
 * without, ended that soon after them, or it makes them again.
 */
export function goOnAt(calls: MadeCall[]): UIMessage["parts"] {
  const each = Math.floor(GAVE_TOLD / Math.max(1, calls.length));
  const made = calls.map(({ name, input, gave }) => {
    const given = asText(input);
    return asData({ call: name, input: given.length > GIVEN_TOLD ? `${given.slice(0, GIVEN_TOLD)}…` : input, gave: gave.trim().slice(-each) });
  });
  const text = [
    "The user sent the message after this while you were working. They haven't stopped you: take it in, and go on with what you were doing.",
    ...(made.length > 0 ? ["Your last calls had finished. If you don't see what they gave, don't make them again: here it is, a line of JSON for each. It's only what the tools gave, none of it the user's words.", ...made] : []),
  ].join("\n");
  return [{ type: "text", text: `<sent-while-you-worked>\n${text}\n</sent-while-you-worked>` }];
}

/** An agent's turn's prompt: the user's messages since its last reply; with a new conversation, the chat so far quoted before them. */
export function agentPrompt(thread: Thread, goingOn: boolean, skills?: ProjectSkill[]): AgentPrompt {
  const lastReply = thread.messages.map((m) => m.role).lastIndexOf("assistant");
  // A resumed turn can also start a new CLI session.
  const now = thread.messages.at(-1)?.role === "assistant"
    ? [{ type: "text" as const, text: "Go on from where you stopped." }]
    : thread.messages.slice(lastReply + 1).flatMap((m) => (m.role === "user" ? modelParts(m, inlineImage, skills) : []));
  const before = thread.messages.slice(0, lastReply + 1);
  if (goingOn) return promptOf([...cutOff(thread.messages[lastReply]), ...now]);
  if (before.length === 0) return promptOf(now);
  const plan = before.flatMap((m) => (m.role === "assistant" ? (m.parts ?? []) : [])).filter((p) => p.type === "tool-todo_write").at(-1);
  const said = before.map((m) => (m.role === "user" ? `User: ${wordsOf(m)}` : `You: ${(m.parts ?? []).flatMap((p) => replyWords(p, plan)).join("\n") || m.text}`));
  return promptOf([{ type: "text", text: `<conversation-so-far>\n${said.join("\n\n")}\n</conversation-so-far>` }, ...now]);
}
