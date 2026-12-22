import { fieldsOf } from "../shared/messages";
import type { Message, Thread } from "../shared/types";
import { textOf } from "./transcript";

type Part = NonNullable<Message["parts"]>[number];

/** Only unversioned files use the old protocol. Never interpret brackets in a current conversation. */
export function migrateMessages(thread: Thread, numbered: boolean): void {
  if (numbered || thread.messages.some(hasOldTools)) {
    thread.messages = conversation(thread.messages);
    // Neither a CLI session nor a cached compaction should bring the old system prompt back.
    delete thread.agentSession;
    return;
  }
  // Before modes, even plain messages had a number. Leave literal teammate messages alone.
  for (const m of thread.messages) {
    if (m.role !== "user" || m.inboxId || m.viaChat || m.fromAgent) continue;
    const text = m.text.replace(/^\[(?:text )?\d+\](?: |$)/, "");
    if (text !== m.text) {
      replaceWords(m, text);
      delete thread.agentSession;
    }
  }
}

function hasOldTools(m: Message): boolean {
  return !!(m.parts?.some((p) => ["item_status", "list_items", "tell_user"].includes(tool(p))) || m.edit?.previous.some(hasOldTools));
}

function replaceWords(m: Message, text: string) {
  for (const part of m.parts ?? []) if (part.type === "text" && part.text === m.text) part.text = text;
  m.text = text;
}

const tool = (part: Part) => part.type === "dynamic-tool" ? part.toolName : part.type.replace(/^tool-/, "");
const actions = new Map([["revoke", "Withdrawn"], ["unrevoke", "Restored"], ["done", "Completed"], ["undone", "Reopened"]]);

function words(m: Message, requests: Map<string, string>): string {
  if (m.fromAgent) return m.text;
  if (m.inboxId || m.viaChat) return m.text.replace(/^\[text \d+\](?: |$)/, "");
  const match = /^\[(?:text |add to |response )?(\d+)\](?: ([\s\S]*))?$/.exec(m.text);
  if (match?.[1]) {
    const text = match[2] ?? "";
    if (!requests.has(match[1])) requests.set(match[1], text);
    return text;
  }
  if (m.text === "[keep going]") return "Continue from where you stopped.";
  const [, action, id] = /^\[(revoke|unrevoke|done|undone) (\d+)\]$/.exec(m.text) ?? [];
  if (action && id) return `${actions.get(action)} request — ${requests.get(id)?.slice(0, 200) || "earlier request"}`;
  return m.text.replace(/^\[(?:question|response(?: "[^"]*")?)\] /, "");
}

function prose(value: unknown): Part[] {
  return typeof value === "string" && value.trim() ? [{ type: "text", text: value }] : [];
}

/** A reply interrupted on an older build may have been saved separately from its chat, with no visibility metadata. */
export const migrateDraft = (parts: Part[]): Part[] => parts.flatMap(convert);

/** Keep locally visible commentary local, even after the chat is edited, synced or used for memory extraction. */
function convert(part: Part): Part[] {
  if (part.type === "data-compaction") return [];
  if (part.type === "text") {
    const local = { ...part, localOnly: true };
    return [local];
  }
  return "toolCallId" in part ? convertTool(part) : [part];
}

function convertTool(part: Extract<Part, { toolCallId: string }>): Part[] {
  const name = tool(part);
  const { id: _id, items: _items, ...input } = fieldsOf(part.input);
  if (["item_status", "list_items"].includes(name)) return [];
  const visible = part.state === "input-available" || part.state === "output-available";
  if (name === "tell_user") return visible ? prose(input.text) : [];
  const { shown, skipped } = fieldsOf(part.output);
  if (name === "ask_user_text" || name === "wait_for_user") {
    if (!visible || shown === false || skipped === true) return [];
    return prose(questionText(input));
  }
  if (name === "ask_user_options" || name === "ask_user") return visible && skipped !== true ? questions(input.questions) : [];
  if (["ask_user_env_var", "request_env_var", "show_widget", "start_agent", "start_background_agent", "message_agent"].includes(name)) return [{ ...part, input }];
  return [part];
}

function questionText({ message, awaiting }: Record<string, unknown>) {
  return typeof message === "string" && message.trim() ? message : awaiting;
}

function questions(entries: unknown): Part[] {
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry: unknown) => {
    const { question, options } = fieldsOf(entry);
    if (typeof question !== "string") return [];
    const labels = Array.isArray(options) ? options.map((option: unknown) => fieldsOf(option).label).filter((label) => typeof label === "string") : [];
    return prose([question, ...labels].join("\n"));
  });
}

function conversation(messages: Message[]): Message[] {
  const requests = new Map<string, string>();
  return messages.map((message) => {
    if (message.edit) message.edit.previous = conversation(message.edit.previous);
    if (message.role === "user") {
      replaceWords(message, words(message, requests));
      return message;
    }
    const parts = (message.parts ?? prose(message.text)).flatMap(convert);
    const { usage: _usage, ...rest } = message;
    return { ...rest, parts, text: textOf(parts) };
  });
}
