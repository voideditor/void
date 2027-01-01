import { useContext } from "react";
import { fieldsOf } from "../shared/messages";
import { lookup, sessionIdOf } from "../shared/sessions";
import type { ThreadInfo } from "../shared/types";
import { SentToAgent } from "./AppLines";
import { OutgoingMessage } from "./ChatMessage";
import { ChatOf } from "./Markdown";
import { useAppState } from "./queries";
import { inputOf, type Part } from "./ToolCall";

/**
 * Whether whom a send_message call names is in `here`'s own session: as its result says; else by name, or by ID, a tab there, as the
 * main process has it (agents.ts familyOf: a side chat's in none but its own). A background agent's ID the page can't place, nor can
 * it place anyone as the call's still being written: a message's own row says no more than it knows till the result.
 */
function isWithin(part: Part, here: string | null, threads: readonly ThreadInfo[]): boolean {
  if (part.state === "output-available") return fieldsOf(part.output).sent === true;
  const { to } = inputOf(part);
  if (part.state === "input-streaming" || typeof to !== "string") return false;
  if (!/^[\da-f]{8}-/i.test(to)) return true;
  const byId = lookup(threads);
  const [from, target] = [byId(here ?? ""), byId(to)];
  if (!from || !target || from === target || target.archivedAt || from.role === "side" || target.role === "side") return false;
  return sessionIdOf(from, byId) === sessionIdOf(target, byId);
}

/** A send_message call: a line, as any to an agent of its session has; to any other chat, a message's own row, with what became of it. */
export function SentMessage({ part }: { part: Part }) {
  const within = isWithin(part, useContext(ChatOf), useAppState()?.threads ?? []);
  return within ? <SentToAgent part={part} parent={false} /> : <OutgoingMessage part={part} />;
}
