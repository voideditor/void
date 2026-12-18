import { REALTIME_SUBSCRIBE_STATES, type RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import { ok, type Cloud, type TaskRow } from "./account";
import { rateDelay } from "./cloudLimits";
import type { Session } from "./cloudSync";

export type Shared = TaskRow & { projects: { repo: string } | null };
type Board = { others: Map<string, Shared>; names: Map<string, string> };
type Events = { changed: () => void; botsChanged: () => void; revoked: () => void; ownRank: (row: TaskRow) => void };
const PAGE = 1000;
const BATCH = 100;

async function readNames(client: Cloud, team: string) {
  const members = ok(await client.rpc("org_members_of", { org: team }));
  // org_members_of returns no rows when this account is no longer a member.
  if (!members.length) throw Object.assign(new Error("You’re not in that team."), { code: "42501" });
  return new Map(members.map((m) => [m.user_id, m.display_name || "Someone"]));
}

/** For a small burst, just the affected rows. On reconnect, use a stable cursor so a deletion on
 * a page already read doesn't move a row on the next page out of reach. */
async function readRows(client: Cloud, team: string, ids: Set<string> | null) {
  const query = () => client.from("tasks").select("*, projects(repo)").eq("org_id", team).is("deleted_at", null);
  if (ids) return ok(await query().in("id", [...ids]));
  const rows: Shared[] = [];
  for (;;) {
    const after = rows.at(-1)?.id;
    const page = query().order("id").limit(PAGE);
    const more = ok(await (after ? page.gt("id", after) : page));
    rows.push(...more);
    if (more.length < PAGE) return rows;
  }
}

export async function readBoard(client: Cloud, team: string) {
  const [rows, names] = await Promise.all([readRows(client, team, null), readNames(client, team)]);
  return { rows, names };
}

/** Only the selected team owns this map. Ignore rows changed during a read: their notifications
 * are already queued for the next read. A missing row (hard or soft delete) removes the task. */
function applyRows(board: Board, rows: Shared[], scope: { ids: Set<string> | null; pending: Set<string> }, local: (row: Shared) => boolean) {
  let changed = false;
  const gone = new Set(scope.ids ?? board.others.keys());
  for (const row of rows) {
    if (scope.pending.has(row.id) || local(row)) continue;
    gone.delete(row.id);
    if (JSON.stringify(board.others.get(row.id)) === JSON.stringify(row)) continue;
    board.others.set(row.id, row);
    changed = true;
  }
  for (const id of gone) if (!scope.pending.has(id) && board.others.delete(id)) changed = true;
  return changed;
}

function subscribe(client: Cloud, team: string, invalidate: (payload: RealtimePostgresChangesPayload<TaskRow>) => void, handlers: Pick<Events, "botsChanged"> & { refresh: () => void }) {
  return client.channel(`tasks:${team}`)
    .on<TaskRow>("postgres_changes", { event: "*", schema: "public", table: "tasks", filter: `org_id=eq.${team}` }, invalidate)
    .on<TaskRow>("postgres_changes", { event: "DELETE", schema: "public", table: "tasks" }, invalidate)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "pr_bot_runs" }, handlers.botsChanged)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "pr_bot_runs" }, handlers.botsChanged)
    .on("postgres_changes", { event: "*", schema: "public", table: "pr_bots", filter: `org_id=eq.${team}` }, handlers.botsChanged)
    .subscribe((status) => {
      // Includes the first subscription: the first read could predate the websocket joining.
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) handlers.refresh();
    });
}

/** Events only invalidate a row. One read runs at a time, with a trailing batch for any events
 * received in flight. Failed reads keep the last good snapshot and retry even without another event. */
export function followBoard(s: Session, team: string, initial: Awaited<ReturnType<typeof readBoard>>, events: Events) {
  const board: Board = { others: new Map(), names: initial.names };
  const hosted = (row: TaskRow) => row.creator_id === s.me.id && (row.device_id === s.device || row.device_id === null);
  const local = (row: Shared) => {
    if (!hosted(row)) return false;
    events.ownRank(row);
    return true;
  };
  let pending = new Set<string>();
  let all = false;
  let closed = false;
  let reading = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  applyRows(board, initial.rows, { ids: null, pending }, local);

  const schedule = (delay = 60) => {
    if (!closed && !reading && !timer) timer = setTimeout(() => void drain(), delay);
  };
  const refresh = () => {
    all = true;
    schedule();
  };
  const invalidate = (payload: RealtimePostgresChangesPayload<TaskRow>) => {
    const id = payload.eventType === "DELETE" ? payload.old.id : payload.new.id;
    if (!id || closed || all) return;
    if (!reading && !board.others.has(id) && !pending.has(id)) {
      // The database can't filter deletes. Ignore other teams' ids, and uploads
      // from this computer unless a teammate may have changed the rank.
      if (payload.eventType === "DELETE" || (!payload.new.rank && hosted(payload.new))) return;
    }
    pending.add(id);
    if (pending.size >= BATCH) all = true;
    schedule();
  };
  const superseded = () => closed || all;
  const denied = (error: unknown) => error instanceof Error && "code" in error && error.code === "42501";
  async function drain() {
    timer = undefined;
    reading = true;
    const ids = all ? null : pending;
    all = false;
    pending = new Set();
    let delay = 60;
    try {
      const rows = await readRows(s.client, team, ids);
      const names = !ids || rows.some((r) => !board.names.has(r.creator_id)) ? await readNames(s.client, team) : null;
      if (superseded()) return;
      const renamed = names && JSON.stringify([...names]) !== JSON.stringify([...board.names]);
      if (names) board.names = names;
      if (applyRows(board, rows, { ids, pending }, local) || renamed) events.changed();
    } catch (error) {
      if (closed) return;
      if (denied(error)) {
        board.others.clear();
        board.names.clear();
        events.revoked();
        return;
      }
      delay = rateDelay(error) ?? 5000;
      all = true;
      console.error("couldn't refresh shared tasks:", error);
    } finally {
      reading = false;
      if (all || pending.size) schedule(delay);
    }
  }
  const channel = subscribe(s.client, team, invalidate, { refresh, botsChanged: events.botsChanged });
  const fallback = setInterval(refresh, 5 * 60_000);
  const stop = () => {
    closed = true;
    clearTimeout(timer);
    clearInterval(fallback);
    return channel.unsubscribe();
  };
  return { board, refresh, stop };
}
