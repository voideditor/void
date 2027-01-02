import { ok } from "./account";
import { sharingBatches } from "./cloudLimits";

// The cloud's rows brought to what's here (cloudSync.ts), a request at a time: read a page at a time, those gone here taken
// down, those that changed sent.

type Answer<T> = PromiseLike<{ data: T; error: null } | { error: { message: string } }>;

/** The most rows Supabase's API gives at once (its max_rows), so what the cloud has is read a page at a time. */
const PAGE = 1000;
/** Rows taken down at once: their ids are in the request's URL, which its gateway takes only so long. */
const GONE_AT_ONCE = 100;

/** `check`, before each request, throws once there's nothing more to do for whoever it was for (signed out, say). */
export function rowSync(check: () => void) {
  /** Every row `page` gives, page after page. */
  async function readAll<R>(page: (from: number, to: number) => Answer<R[]>): Promise<R[]> {
    const rows: R[] = [];
    for (;;) {
      check();
      const more = ok(await page(rows.length, rows.length + PAGE - 1));
      rows.push(...more);
      if (more.length < PAGE) return rows;
    }
  }

  /**
   * What was last sent of a task's chats, or a chat's messages; as this run first sends them, what the cloud has of them (`page`):
   * sent by a run before, each goes again, or is taken down if it's gone here, as its place may be one here needs (a
   * message's seq: a reply cut off as the app quit, a message since gone, those after it a place on).
   */
  async function keptOf(sent: Map<string, Map<string, string>>, id: string, page: (from: number, to: number) => Answer<{ id: string; seq?: number }[]>): Promise<Map<string, string>> {
    const known = sent.get(id);
    if (known) return known;
    const kept = new Map((await readAll(page)).map((row) => [row.id, row.seq === undefined ? "" : JSON.stringify({ seq: row.seq })]));
    sent.set(id, kept);
    return kept;
  }

  /** Rows gone here taken down, before the rest are sent (sync), so their places are free. */
  async function clear(kept: Map<string, string>, gone: (id: string) => boolean, remove: (ids: string[]) => Answer<unknown>): Promise<void> {
    const ids = [...kept.keys()].filter(gone);
    for (let i = 0; i < ids.length; i += GONE_AT_ONCE) {
      const some = ids.slice(i, i + GONE_AT_ONCE);
      check();
      ok(await remove(some));
      for (const id of some) kept.delete(id);
    }
  }

  /** Rows as they are here: those that changed. */
  async function sync<R extends { id: string }>(kept: Map<string, string>, rows: R[], upsert: (rows: R[]) => Answer<unknown>): Promise<void> {
    const fresh = rows.filter((row) => kept.get(row.id) !== JSON.stringify(row));
    for (const batch of sharingBatches(fresh, kept)) {
      check();
      ok(await upsert(batch));
      for (const row of batch) kept.set(row.id, JSON.stringify(row));
    }
  }

  return { readAll, keptOf, clear, sync };
}
