import { compactionShown } from "../shared/compacting";
import { fromApp, userCall } from "../shared/spec";
import type { Message } from "../shared/types";

/**
 * A chat as an agent reads it (agent/history.ts: this computer's chats, and the team's from the cloud, teamChats.ts): each
 * message the user's words, or the agent's and its tool calls, a line each, in turn ([tool, what it was given] → what came
 * of it, each cut short); a reply still being written, so marked.
 */

/** A tool call's input, and its result, cut to these on its line. */
const INPUT_CHARS = 160;
export const RESULT_CHARS = 200;

type Part = NonNullable<Message["parts"]>[number];

/** What a tool call was given or gave, on one line, cut to `max`. */
function oneLine(value: unknown, max: number): string {
  const text = (typeof value === "string" ? value : JSON.stringify(value ?? {})).replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** A part that's a tool call: its tool's name, what it was given, and what came of it (its result, or its error). */
function callOf(part: Part): { name: string; input: unknown; result: unknown; failed: boolean } | null {
  if (!("toolCallId" in part)) return null;
  const name = part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length);
  if (part.state === "output-error") return { name, input: part.input, result: part.errorText, failed: true };
  return { name, input: part.input, result: part.state === "output-available" ? part.output : undefined, failed: false };
}

function callLine(part: Part, resultChars: number): string | null {
  const call = callOf(part);
  if (!call) return null;
  const done = call.result === undefined ? "" : ` → ${call.failed ? "failed: " : ""}${oneLine(call.result, resultChars)}`;
  return `[${call.name} ${oneLine(call.input, INPUT_CHARS)}]${done}`;
}

function userLine(message: Message, user: string): string {
  // Another chat’s words are literal, even if they begin with [agent report] or [terminal].
  if (message.fromAgent) return `[Agent message from ${JSON.stringify(message.fromAgent.name)}] ${message.text}`;
  if (message.viaChat) {
    const person = oneLine(message.sender?.name ?? user, 120);
    const from = message.viaChat === true || !("title" in message.viaChat) ? "" : ` in ${JSON.stringify(message.viaChat.title)}`;
    return `${person} via agent${from}: ${message.text}`;
  }
  // An agent's report (a branch's agent's to its Main agent, a subagent's to its chat), a command's output: the app's, as
  // it says, not the user's.
  if (fromApp(userCall(message.text))) return message.text;
  const person = message.inboxId ? oneLine(message.sender?.name ?? "Teammate", 120) : user;
  return `${message.app ? "Void" : person}: ${message.text}`;
}

/**
 * A message's lines: the user's words (`user`, who they are: "User", or a teammate by name); or the agent's words and each of
 * its tool calls on a line of its own, in turn (results cut to `resultChars`); `going`, a reply still being written.
 */
export function linesOf(message: Message, { user = "User", resultChars = RESULT_CHARS, going = false } = {}): string[] {
  if (message.role === "user") return [userLine(message, user)];
  if (!message.parts) return [`Assistant: ${message.text}`];
  const lines = message.parts.flatMap((part) => {
    if (part.type === "text") return part.text.trim() ? [`Assistant: ${part.text}`] : [];
    // Only one made: a reply still being written may hold one going (Compacting).
    if (part.type === "data-compaction") return compactionShown("data" in part ? part.data : null) === "compacted" ? ["[The chat before this was summarized.]"] : [];
    const line = callLine(part, resultChars);
    return line ? [line] : [];
  });
  return going ? [...lines, "(still working)"] : lines;
}

/** Its words alone: what's in its text parts (a message from the cloud has only those). */
export const textOf = (parts: Message["parts"]): string => (parts ?? []).flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n");
