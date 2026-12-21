import { fieldsOf } from "../shared/specState";
import { fromApp, userCall } from "../shared/spec";
import type { ChatMode, Message } from "../shared/types";

type Display = "note" | "question" | "working" | "done";
type SharedText = { type: "text"; text: string; voidItem?: number; voidDisplay?: Display; voidFinished?: true };
type Fields = ReturnType<typeof fieldsOf>;

function text(value: string): SharedText {
  const cut = value.length > 100_000 ? value.slice(0, 4000) + "…" : value;
  // PostgreSQL JSON rejects NUL and unpaired surrogates, including an emoji split at the size limit.
  return { type: "text", text: cut.replaceAll("\0", "�").replace(/[\ud800-\udfff]/gu, "�") };
}
const itemNumber = (id: unknown) => typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : undefined;

function display(kind: unknown, id: unknown, value: unknown): SharedText[] {
  const item = itemNumber(id);
  if (kind === "working" || kind === "done") return item ? [{ ...text(""), voidItem: item, voidDisplay: kind }] : [];
  if (kind !== "note" && kind !== "question") return [];
  if (typeof value !== "string" || !value.trim()) return [];
  return [{ ...text(value), ...(item && { voidItem: item }), voidDisplay: kind }];
}

function question(value: unknown): string {
  const { question, options } = fieldsOf(value);
  if (typeof question !== "string") return "";
  const labels = Array.isArray(options) ? options.map((o: unknown) => fieldsOf(o).label).filter((label) => typeof label === "string") : [];
  return [question, ...labels].join("\n");
}

function callName(part: Fields) {
  if (part.type === "dynamic-tool") return part.toolName;
  return typeof part.type === "string" && part.type.startsWith("tool-") ? part.type.slice(5) : "";
}

function statusDisplay(id: unknown, status: unknown) {
  if (status === "done" || status === "irrelevant") return display("done", id, "");
  if (status === "working" || status === "in_progress") return display("working", id, "");
  return [];
}

/** A text question's words: none for one never asked (the user had written since) or skipped, as a question with options skipped. */
function textQuestion(part: Fields, id: unknown, words: unknown): SharedText[] {
  const { shown, skipped } = fieldsOf(part.output);
  return shown === false || skipped === true ? [] : display("question", id, words);
}

/** A tool may produce visible words. Copy just those fields, never the call, result, or provider metadata. */
function visibleCall(part: Fields, spec: boolean): SharedText[] {
  if (part.state !== "input-available" && part.state !== "output-available") return [];
  const { id, status, text, message, awaiting, questions } = fieldsOf(part.input);
  switch (callName(part)) {
    case "tell_user": return display("note", id, text);
    case "ask_user_text":
    case "wait_for_user": return textQuestion(part, id, typeof message === "string" && message.trim() ? message : awaiting);
    case "ask_user_options":
    case "ask_user": return Array.isArray(questions) && fieldsOf(part.output).skipped !== true ? display("question", id, questions.map(question).filter(Boolean).join("\n\n")) : [];
    case "item_status": return spec ? statusDisplay(id, status) : [];
    default: return [];
  }
}

function assistantPart(part: Fields, spec: boolean): SharedText[] {
  if (part.type !== "text") return visibleCall(part, spec);
  if (part.voidDisplay !== undefined) return display(part.voidDisplay, part.voidItem, part.text);
  // Plain model text belongs to the hidden transcript in Spec mode.
  return !spec && typeof part.text === "string" && part.text.trim() ? [text(part.text)] : [];
}

function visibleParts(parts: unknown[], role: string, mode: ChatMode) {
  const kept: SharedText[] = [];
  const files: SharedText[] = [];
  for (const raw of parts) {
    const part = fieldsOf(raw);
    if (part.type === "file") files.push(text("(" + (typeof part.filename === "string" ? part.filename : "a file") + ")"));
    else if (role === "assistant") kept.push(...assistantPart(part, mode === "spec"));
    else if (part.type === "text" && typeof part.text === "string" && part.text.length) kept.push(text(part.text));
  }
  // A numbered request must come first so file labels cannot hide its Spec number.
  const first = files[0];
  if (first && kept.length) first.text = "\n" + first.text;
  return kept.concat(files);
}

/** Used on upload and on reads from older hosts. Build a fresh allowlisted representation at both boundaries. */
export function trimmed(parts: unknown, role = "assistant", mode: ChatMode = "chat", finished = false): SharedText[] {
  if (!Array.isArray(parts) || (role !== "user" && role !== "assistant")) return [];
  const result = bounded(visibleParts(parts, role, mode));
  const first = fieldsOf(parts[0]);
  const ended = finished || (first.type === "text" && first.voidFinished === true);
  if (role === "assistant" && mode === "spec" && ended) {
    // The completion checkmark can be the only visible change in a Spec turn.
    const marker = result[0] ?? text("");
    marker.voidFinished = true;
    if (!result.length) result.push(marker);
  }
  return result;
}

/** Leave space for PostgreSQL's JSON formatting and a truncation notice inside the 1 MiB row limit. */
function bounded(parts: SharedText[]): SharedText[] {
  const notice = text("(The rest of this message was too large to share.)");
  let left = 800 * 1024 - Buffer.byteLength(JSON.stringify([notice])) - 32;
  for (const [i, part] of parts.entries()) {
    left -= Buffer.byteLength(JSON.stringify(part)) + 1;
    if (left < 0) return [...parts.slice(0, i), notice];
  }
  return parts;
}

export function sharedParts(m: Message, mode: ChatMode) {
  if (m.inheritedFromFork || m.app || m.summary) return [];
  if (m.role === "user") {
    // The server verifies a teammate's exact text, including on the first row of a new conversation.
    if (m.inboxId) return [{ type: "text" as const, text: m.text }];
    if (!m.sender && !m.viaChat && fromApp(userCall(m.text))) return [];
  }
  return trimmed(m.parts ?? [{ type: "text", text: m.text }], m.role, mode, m.finished);
}
