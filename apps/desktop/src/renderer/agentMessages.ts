import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { fieldsOf } from "../shared/messages";
import type { Part } from "./ToolCall";

/** Earlier calls named a background agent only in its start result. While sending we have just the target. */
function started(part: Part): [string, string][] {
  const output = fieldsOf(part.output);
  const title = output.agent ?? fieldsOf(part.input).title;
  if (typeof title !== "string" || !title || part.state === "output-error") return [];
  return typeof output.id === "string" ? [[title, title], [output.id, title]] : [[title, title]];
}

function address(part: Part, helpers: Map<string, string>): Part {
  const name = getToolName(part);
  const output = fieldsOf(part.output);
  const input = fieldsOf(part.input);
  const target = output.id ?? input.agent ?? input.to;
  const known = typeof target === "string" ? helpers.get(target) : undefined;
  // Stopped before it went, it has the row any message not sent has.
  if (!(output.background ?? known) || output.status === "not-sent") return part;
  const agent = name === "message_parent" ? "parent agent" : output.name ?? known ?? target;
  return { ...part, type: "dynamic-tool", toolName: "message_background_agent", input: { ...input, agent } };
}

const relevant = new Set(["start_background_agent", "send_message", "message_agent", "message_parent"]);
const cached = new WeakMap<UIMessage, { starts: [string, string][]; shown: UIMessage }>();

/** Only the display copy changes. Reuse older rows as a new reply streams in. */
export function addressed(message: UIMessage, helpers: Map<string, string>): UIMessage {
  if (message.role !== "assistant") return message;
  const saved = cached.get(message);
  if (saved) {
    for (const [id, name] of saved.starts) helpers.set(id, name);
    return saved.shown;
  }
  const starts: [string, string][] = [];
  let parts: UIMessage["parts"] | undefined;
  for (const [i, part] of message.parts.entries()) {
    if (!isToolUIPart(part) || !relevant.has(getToolName(part))) continue;
    if (getToolName(part) === "start_background_agent") {
      const agents = started(part);
      for (const [id, name] of agents) helpers.set(id, name);
      starts.push(...agents);
    } else {
      const shown = address(part, helpers);
      if (shown !== part) (parts ??= message.parts.slice())[i] = shown;
    }
  }
  const shown = parts ? { ...message, parts } : message;
  cached.set(message, { starts, shown });
  return shown;
}
