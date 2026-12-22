import type { UIMessage } from "ai";
import { fieldsOf } from "../shared/messages";
import { addressed } from "./agentMessages";

const prefix = "[agent report] ";

/** Use authenticated routing metadata, never the words of an incoming message. */
function backgroundSender(message: UIMessage) {
  const { fromAgent, sender, inboxId, viaChat } = fieldsOf(message.metadata);
  const { id, name, background } = fieldsOf(fromAgent);
  return !sender && !inboxId && !viaChat && background === true && typeof id === "string" && typeof name === "string" ? { id, name } : null;
}

/** Live steering chunks and older chats can lack the app flag. Never fold a teammate's words. */
function isReport(message: UIMessage): boolean {
  if (message.role !== "user" || message.parts.length !== 1) return false;
  if (message.parts[0]?.type === "text" && backgroundSender(message)) return true;
  const { metadata } = message;
  if (metadata && typeof metadata === "object" && ("inboxId" in metadata || "viaChat" in metadata || "sender" in metadata || "fromAgent" in metadata)) return false;
  const part = message.parts[0];
  return part?.type === "text" && part.text.startsWith(prefix) && part.text.length > prefix.length;
}

/** Convert only the display copy. Each report keeps its own key even when one agent sends several. */
function displayParts(message: UIMessage): UIMessage["parts"] {
  const part = message.parts[0];
  if (message.role !== "user" || part?.type !== "text") return message.parts;
  const agent = backgroundSender(message);
  if (agent) return [{ type: "tool-background_message", toolCallId: `message-${message.id}`, state: "output-available", input: { ...agent, text: part.text }, output: {} }];
  const [title = "", ...body] = part.text.slice(prefix.length).split("\n");
  return [{
    type: title.startsWith("Background agent ") ? "tool-background_agent_report" : "tool-agent_report",
    toolCallId: `report-${message.id}`,
    state: "output-available",
    input: { title },
    output: { report: body.join("\n").trim() },
  }];
}

// Keep old replies memoized as new text streams in, including the ones with many reports.
const joined = new WeakMap<UIMessage, { source: UIMessage[]; message: UIMessage }>();
function join(first: UIMessage, source: UIMessage[]): UIMessage {
  const saved = joined.get(first);
  if (saved && saved.source.length === source.length && source.every((m, i) => m === saved.source[i])) return saved.message;
  const message: UIMessage = { id: first.id, role: "assistant", parts: source.flatMap(displayParts) };
  joined.set(first, { source, message });
  return message;
}

const NONE: ReadonlySet<string> = new Set();

/**
 * Reports split a reply in the model's history. Join the pieces for display so the usual tool grouping
 * spans the reports, stopping at visible prose, questions and other messages as it does within a reply. A piece whose turn
 * ended with edits (`edited`: their IDs, Message.edits) ends its run, and starts none, so each turn's edits block shows
 * right after it; `editsOf`, a joined message's piece that has them, by the joined message's ID (Undo goes by the piece's).
 */
export function groupReports(messages: UIMessage[], edited: ReadonlySet<string> = NONE) {
  const shown: UIMessage[] = [];
  const previous = new Map<UIMessage, UIMessage | undefined>();
  const editsOf = new Map<string, string>();
  const ended = (message: UIMessage | undefined) => !!message && (edited.has(message.id) || editsOf.has(message.id));
  let run: UIMessage[] = [];
  const close = () => {
    const [first, last] = [run[0], run.at(-1)];
    if (!first || !last) return;
    const message = join(first, run);
    if (edited.has(last.id)) editsOf.set(message.id, last.id);
    shown.push(message);
    run = [];
  };
  const helpers = new Map<string, string>();
  for (const [i, original] of messages.entries()) {
    const message = addressed(original, helpers);
    if (isReport(message)) {
      if (!run.length && shown.at(-1)?.role === "assistant" && !ended(shown.at(-1))) run = shown.splice(-1);
      run.push(message);
    } else if (run.length && message.role === "assistant" && run.at(-1)?.role === "user") {
      run.push(message);
      if (edited.has(message.id)) close();
    } else {
      close();
      // Only the immediately preceding message can ask the question above a user's answer, not the whole run.
      if (message.role === "user") previous.set(message, messages[i - 1]);
      shown.push(message);
    }
  }
  close();
  return { shown, previous, editsOf };
}
