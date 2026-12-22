import { appOutput, fieldsOf } from "../shared/messages";
import type { Message } from "../shared/types";
import { textOf } from "./transcript";

type SharedText = { type: "text"; text: string };
type Fields = ReturnType<typeof fieldsOf>;

function text(value: string): SharedText {
  const cut = value.length > 100_000 ? value.slice(0, 4000) + "…" : value;
  // PostgreSQL JSON rejects NUL and unpaired surrogates, including an emoji split at the size limit.
  return { type: "text", text: cut.replaceAll("\0", "�").replace(/[\ud800-\udfff]/gu, "�") };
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

/**
 * A tool may produce visible questions. Copy just those fields, never the call, result, or provider metadata. Only once it
 * has a result: still in progress, it may yet not be shown (the user wrote first: not asked), and an upload then can't be
 * taken back from teammates.
 */
function visibleQuestion(part: Fields): string {
  if (part.state !== "output-available") return "";
  const { shown, skipped } = fieldsOf(part.output);
  if (shown === false || skipped === true) return "";
  const { message, awaiting, questions } = fieldsOf(part.input);
  switch (callName(part)) {
    case "ask_user_text":
    case "wait_for_user":
      if (typeof message === "string" && message.trim()) return message;
      return typeof awaiting === "string" ? awaiting : "";
    case "ask_user_options":
    case "ask_user": return Array.isArray(questions) ? questions.map(question).filter(Boolean).join("\n\n") : "";
    default: return "";
  }
}

/** Used on upload and on reads from older hosts. Build a fresh allowlisted representation at both boundaries. */
export function trimmed(parts: unknown, role = "assistant"): SharedText[] {
  if (!Array.isArray(parts) || (role !== "user" && role !== "assistant")) return [];
  return bounded(visibleParts(parts, role));
}

function visibleParts(parts: unknown[], role: string) {
  const kept: SharedText[] = [];
  const files: SharedText[] = [];
  for (const raw of parts) {
    const part = fieldsOf(raw);
    if (part.localOnly === true) continue;
    if (part.type === "file") files.push(text("(" + (typeof part.filename === "string" ? part.filename : "a file") + ")"));
    else if (role === "assistant") {
      const words = part.type === "text" ? part.text : visibleQuestion(part);
      if (typeof words === "string" && words.trim()) kept.push(text(words));
    } else if (part.type === "text" && typeof part.text === "string" && part.text.length) kept.push(text(part.text));
  }
  const first = files[0];
  if (first && kept.length) first.text = "\n" + first.text;
  return kept.concat(files);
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

export function sharedParts(m: Message) {
  if (m.inheritedFromFork || m.app || m.summary) return [];
  if (m.role === "user") {
    // The server verifies a teammate's exact text, including on the first row of a new conversation.
    if (m.inboxId) return [{ type: "text" as const, text: m.text }];
    if (appOutput(m)) return [];
  }
  return trimmed(m.parts ?? [{ type: "text", text: m.text }], m.role);
}

export type DisplayRow = { role: string; is_app: boolean; parts: unknown; sender_id: string | null; via_chat?: boolean };

/** Apply the same read filter to the remote view, listings, search hits and transcripts. */
export function receivedParts(row: DisplayRow) {
  if (row.is_app) return [];
  const parts = trimmed(row.parts, row.role);
  if (row.role === "user" && !row.sender_id && !row.via_chat && appOutput({ text: textOf(parts) })) return [];
  return parts;
}
