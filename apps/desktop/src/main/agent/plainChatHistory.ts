import { hasSpecTools, plainChatMessage, syncedChatMode } from "../../shared/newChat";
import { userCall, type Action } from "../../shared/spec";
import { fieldsOf } from "../../shared/specState";
import type { Message, RemoteChat, Thread, ThreadInfo } from "../../shared/types";
import { textOf } from "../transcript";

type Part = NonNullable<Message["parts"]>[number];

const actions: Record<Action, string> = { revoke: "Withdrawn", unrevoke: "Restored", done: "Completed", undone: "Reopened" };

/** Keep the words and files, translating controls from older Specs into ordinary conversation. */
function userWords(text: string, requests: Map<number, string>): string {
  const call = userCall(text);
  if (call.name === "text" && !requests.has(call.id)) requests.set(call.id, call.text);
  if (call.name === "keep going") return "Continue from where you stopped.";
  if (call.name === "report" || call.name === "terminal") return text;
  if ("text" in call) return call.text;
  return `${actions[call.name]} request — ${requests.get(call.id)?.slice(0, 200) || "earlier request"}`;
}

/** Assistant notes and questions survive as prose. The old calls and their item-specific instructions do not. */
function prose(value: unknown): Part[] {
  return typeof value === "string" && value.trim() ? [{ type: "text", text: value }] : [];
}

function questions(value: unknown): Part[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const { question, options } = fieldsOf(entry);
    if (typeof question !== "string") return [];
    const labels = Array.isArray(options) ? options.map((option: unknown) => fieldsOf(option).label).filter((label) => typeof label === "string") : [];
    return prose([question, ...labels].join("\n"));
  });
}

function chatPart(part: Part): Part[] {
  // A cached summary includes a copy of the original protocol. Rebuild it from the converted history as needed.
  if (part.type === "data-compaction") return [];
  if (!("toolCallId" in part)) return [part];
  const name = part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length);
  const { id: _id, items: _items, ...input } = fieldsOf(part.input);
  if (name === "item_status" || name === "list_items") return [];
  if (name === "tell_user") return prose(input.text);
  if (name === "ask_user_text" || name === "wait_for_user") return prose(input.message ?? input.awaiting);
  if (name === "ask_user_options" || name === "ask_user") return questions(input.questions);
  if (["ask_user_env_var", "request_env_var", "show_widget", "start_agent", "start_background_agent", "message_agent"].includes(name)) return [{ ...part, input }];
  return [part];
}

/** Convert a Spec to Chat at a fork or handover. Never reinterpret text from an existing Chat. */
export function plainChatHistory(messages: Message[]): Message[] {
  const requests = new Map<number, string>();
  return messages.map((message) => {
    if (message.fromAgent) return message;
    if (message.role === "user") {
      const text = userWords(message.text, requests);
      const parts = message.parts?.map((part) => part.type === "text" && part.text === message.text ? { ...part, text } : part);
      const edit = message.edit && { ...message.edit, previous: plainChatHistory(message.edit.previous) };
      return { ...message, text, ...(parts && { parts }), ...(edit && { edit }) };
    }
    if (!message.parts) return message;
    const parts = message.parts.flatMap(chatPart);
    const { usage: _usage, ...rest } = message;
    return { ...rest, parts, text: textOf(parts) };
  });
}

/** A previous agent session has its own cached instructions. Restart from the converted chat instead. */
export function asAgentChat(thread: Thread): Thread {
  if (thread.mode !== "spec") return thread;
  const { agentSession: _session, ...rest } = thread;
  return { ...rest, mode: "chat", messages: plainChatHistory(thread.messages) };
}

/** A chat's info as asAgentChat makes it: in Chat mode, its messages plain chat's, nothing asked. */
export function asAgentInfo(info: ThreadInfo): ThreadInfo {
  if (info.mode !== "spec") return info;
  const { agentSession: _session, ...rest } = info;
  return { ...rest, mode: "chat", awaiting: false, specWaits: false, asked: info.asked?.replace(/^\[(?:text )?\d+\](?: |$)/, "") ?? null };
}

/** The shared chat's kind takes precedence over any Spec mode inherited from its manager. */
export function sharedChatHistory(kind: RemoteChat["kind"], messages: Message[]): Pick<RemoteChat, "mode" | "messages"> {
  const mode = syncedChatMode(messages[0]?.parts?.[0]);
  if (mode === "chat") return { mode, messages };
  if (mode === "spec" || hasSpecTools(messages)) {
    return kind === "manager" ? { mode: "spec", messages } : { mode: "chat", messages: plainChatHistory(messages) };
  }
  return { mode: "chat", messages: messages.map(plainChatMessage) };
}
