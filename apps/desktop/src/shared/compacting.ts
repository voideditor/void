import type { UIMessage } from "ai";

/**
 * A compaction as a reply's "data-compaction" part has it (docs/design.md, Compacted): going (Compacting, its summary being
 * written); made (Compacted: Void's own, its summary to open, or an agent's, with its summary where it says it); or neither
 * (one an agent dropped, or one begun ahead and never gone on from, which shows as nothing and isn't kept).
 */
export function compactionShown(data: unknown): "compacting" | "compacted" | null {
  if (typeof data !== "object" || data === null) return null;
  if ("compacting" in data && data.compacting === true) return "compacting";
  return ("summary" in data && typeof data.summary === "string") || ("compacted" in data && data.compacted === true) ? "compacted" : null;
}

/** Saved of a reply besides its words, finished tool calls and compactions made: its steps' starts and the steering it took in. */
const KEPT = new Set(["step-start", "steering-message"]);

/** The stream is append-only. Codex can abandon an in-progress message when it takes a steer. */
export function discardedText(part: UIMessage["parts"][number]): boolean {
  return part.type === "text" && part.providerMetadata?.void?.discarded === true;
}

/**
 * A reply's part, saved: not empty words, nor a tool call cut off before its result (one can't be sent back to a model), nor a
 * compaction not made (one still going as the reply stopped, one begun ahead and never gone on from, or one an agent dropped).
 */
export function savedPart(part: UIMessage["parts"][number]): boolean {
  if (part.type === "text") return !discardedText(part) && part.text.trim() !== "";
  if (part.type === "data-compaction") return compactionShown("data" in part ? part.data : null) === "compacted";
  return KEPT.has(part.type) || ("toolCallId" in part && (part.state === "output-available" || part.state === "output-error"));
}
