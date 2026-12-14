/**
 * A compaction as a reply's "data-compaction" part has it (docs/design.md, Compacted): going (Compacting, its summary being
 * written); made (Compacted: Void's own, its summary to open, or an agent's, with its summary where it says it); or neither
 * (one an agent dropped, which shows as nothing and isn't kept).
 */
export function compactionShown(data: unknown): "compacting" | "compacted" | null {
  if (typeof data !== "object" || data === null) return null;
  if ("compacting" in data && data.compacting === true) return "compacting";
  return ("summary" in data && typeof data.summary === "string") || ("compacted" in data && data.compacted === true) ? "compacted" : null;
}
