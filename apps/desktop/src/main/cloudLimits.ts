import type { UIMessage } from "ai";

/** Shared tool inputs and outputs are cut to 4,000 characters. Text is cut once it exceeds 25 times that. */
const PART_CHARS = 4000;
const LIMITS = { input: PART_CHARS, output: PART_CHARS, text: PART_CHARS * 25 };

/** Pictures and files stay here. */
function sharedPart(part: UIMessage["parts"][number]): object {
  if (part.type === "file") return { type: "text", text: `(${part.filename ?? "a file"})` };
  // Keep retrieved notes and drafts from earlier versions out of the searchable shared transcript.
  const tool = part.type === "dynamic-tool" ? part.toolName : part.type;
  if (/^(?:tool-)?(?:(?:add|update|read)_memory|(?:list|search)_memories)$/.test(tool)) {
    return { type: "text", text: `(${tool.replace(/^tool-/, "")})` };
  }
  const cut: Record<string, unknown> = { ...part };
  for (const [key, limit] of Object.entries(LIMITS)) {
    const value = cut[key];
    const json = typeof value === "string" ? value : JSON.stringify(value);
    if (value !== undefined && json.length > limit) cut[key] = `${json.slice(0, PART_CHARS)}…`;
  }
  return cut;
}

/** Leave room for PostgreSQL's jsonb formatting under the 1 MiB limit on parts. Only the shared copy is cut. */
export function trimmed(parts: UIMessage["parts"]): object[] {
  const notice = { type: "text", text: "(The rest of this message was too large to share.)" };
  const kept: object[] = [];
  let left = 800 * 1024 - Buffer.byteLength(JSON.stringify([notice]));
  for (const part of parts) {
    const value = sharedPart(part);
    left -= Buffer.byteLength(JSON.stringify(value)) + 1;
    if (left < 0) return [...kept, notice];
    kept.push(value);
  }
  return kept;
}

export function rateDelay(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const code = "code" in error ? error.code : undefined;
  if (code !== "PT429" && code !== "429" && !("status" in error && error.status === 429)) return null;
  const details = "details" in error ? error.details : undefined;
  const seconds = Number(details);
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86_400 ? seconds * 1000 : 60_000;
}

/** A rate limit pauses uploads for this account. An oversized row only delays its task.
 * A takedown (empty task id) can still run, unless the server refused a takedown too. */
export class SharingLimits {
  private readonly deadlines = new Map<string, number>();

  private waiting(key: string) {
    const until = this.deadlines.get(key);
    if (!until) return false;
    if (until > Date.now()) return true;
    this.deadlines.delete(key);
    return false;
  }

  paused(account: string, task: string): boolean {
    return (task !== "" && this.waiting(account)) || this.waiting(`${account}:${task}`);
  }

  defer(account: string, task: string, error: unknown): boolean {
    if (!error || typeof error !== "object") return false;
    const code = "code" in error ? error.code : undefined;
    const status = "status" in error ? error.status : undefined;
    const key = `${account}:${task}`;
    if (code === "PT413" || code === "413" || status === 413) {
      this.deadlines.set(key, Date.now() + 300_000);
      return true;
    }
    const delay = rateDelay(error);
    if (delay === null) return false;
    const until = Date.now() + delay;
    this.deadlines.set(account, Math.max(this.deadlines.get(account) ?? 0, until));
    if (!task) this.deadlines.set(key, until);
    return true;
  }
}

/** Restarting sends the whole history again. Keep moves together for the deferred
 * unique (chat_id, seq) constraint. Send them first to free any reused positions.
 * Other rows can make progress in smaller batches, even across a cooldown. */
export function sharingBatches<R extends { id: string }>(rows: R[], kept: ReadonlyMap<string, string>): R[][] {
  const moves: R[] = [];
  const batches: R[][] = [];
  let bytes = 0;
  for (const row of rows) {
    const before = kept.get(row.id);
    const saved: unknown = before && "seq" in row ? JSON.parse(before) : null;
    if (saved && typeof saved === "object" && "seq" in saved && "seq" in row && saved.seq !== row.seq) {
      moves.push(row);
      continue;
    }
    const length = Buffer.byteLength(JSON.stringify(row)) + 1;
    let batch = batches.at(-1);
    if (!batch || batch.length >= 400 || bytes + length > 4 * 1024 * 1024) {
      batch = [];
      batches.push(batch);
      bytes = 0;
    }
    batch.push(row);
    bytes += length;
  }
  if (moves.length) batches.unshift(moves);
  return batches;
}
