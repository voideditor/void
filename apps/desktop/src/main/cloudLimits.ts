export function rateDelay(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const code = "code" in error ? error.code : undefined;
  if (code !== "PT429" && code !== "429" && !("status" in error && error.status === 429)) return null;
  const details = "details" in error ? error.details : undefined;
  const seconds = Number(details);
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86_400 ? seconds * 1000 : 60_000;
}

/** A round of sharing every 1.5 s; for the checks (--mock-ai), as often as VOID_SHARE_EVERY_MS says (cloudSync.ts counts them). */
export const ROUND = (process.argv.includes("--mock-ai") && Number(process.env.VOID_SHARE_EVERY_MS)) || 1500;
const HOUR = 3_600_000;

/** Whether the server's rules refused it (a 4xx), as they would the same again: not the network or the server failing, nor a sign-in to renew. */
function isRefusal(error: unknown): boolean {
  const status = error && typeof error === "object" && "status" in error ? error.status : undefined;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 401 && status !== 408;
}

/** A rate limit pauses uploads for this account. An oversized row only delays its task.
 * A takedown (empty task id) can still run, unless the server refused a takedown too.
 * What the server's rules refuse, it refuses again: tried once more next round, from a fresh read, then half as often each
 * time, down to once an hour, till it goes (the server put right, say, or what was wrong changed here). */
export class SharingLimits {
  private readonly deadlines = new Map<string, number>();
  /** How many times in a row each has been refused. */
  private readonly refusals = new Map<string, number>();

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

  refused(account: string, task: string, error: unknown): void {
    if (!isRefusal(error)) return;
    const key = `${account}:${task}`;
    const before = this.refusals.get(key) ?? 0;
    this.refusals.set(key, before + 1);
    this.deadlines.set(key, Date.now() + Math.min(HOUR, ROUND * (2 ** before - 1)));
  }

  /** It went: refused again some day, that's the first time. */
  went(account: string, task: string): void {
    this.refusals.delete(`${account}:${task}`);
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
