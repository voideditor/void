import { userCall } from "../shared/spec";
import type { Message, Thread } from "../shared/types";
import { ok } from "./account";
import type { Session } from "./cloudSync";
import { store } from "./data";
import { emit } from "./ipc";

/** Saved with the local message, even offline. The plan counts human sends across tasks, including
 * private ones, but the only usage data sent to the server is the team and random message IDs. */
export function noteTeamSend(thread: Thread, message: Message): void {
  if (!thread.teamId || thread.unassigned) return;
  const name = thread.mode === "spec" ? userCall(message.text).name : "message";
  if (name === "done" || name === "undone" || name === "revoke" || name === "unrevoke") return;
  // An incoming prompt was already reserved as the sender when it entered the inbox.
  (thread.pendingTeamSends ??= []).push({ id: message.id, at: Date.now(), ...(message.inboxId && { reserved: true as const }) });
}

interface Plan {
  seats: number;
  checked: number;
  pending: number;
  prompted: number;
}

const plans = new WeakMap<Session, Map<string, Plan>>();
const retry = process.argv.includes("--mock-ai") ? 1_000 : 15_000;

function planOf(s: Session, team: string) {
  const byTeam = plans.get(s) ?? new Map<string, Plan>();
  plans.set(s, byTeam);
  const plan = byTeam.get(team) ?? { seats: 0, checked: 0, pending: 0, prompted: 0 };
  byTeam.set(team, plan);
  return plan;
}

/** Check again when returning from the browser, even if the usual retry isn't due yet. */
export function refreshSyncPlans(s: Session) {
  for (const plan of plans.get(s)?.values() ?? []) plan.checked = 0;
}

/** A direct write may race a teammate taking the last slot. The database has the final say. */
export function syncRefused(s: Session, team: string, error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error) || error.code !== "PT402") return false;
  const plan = planOf(s, team);
  plan.seats = Number("details" in error && error.details) || 2;
  plan.checked = 0;
  return true;
}

/** At the cutoff only the already admitted prefix can be published. Don't advance any other
 * chat's sync state or trim the server's transcript to that prefix. */
export type SyncPlan = { seats: number; accepted: Set<string> };

/** Resolve in send order across all of this team's tasks. Idempotent IDs let the next sync
 * safely retry after a lost acknowledgment, including the exact message that took the last slot. */
async function admit(s: Session, team: string, threads: Thread[], plan: Plan) {
  const entries = threads.flatMap((t) => t.pendingTeamSends ?? []).filter((e) => !e.reserved).sort((a, b) => a.at - b.at);
  const accepted = new Set<string>();
  for (let i = 0; i < entries.length; i += 100) {
    const ids = entries.slice(i, i + 100).map((entry) => entry.id);
    const [result] = ok(await s.client.rpc("reserve_team_messages", { org: team, message_ids: ids }));
    if (!result || result.accepted < 0 || result.accepted > ids.length || (!result.seats && result.accepted !== ids.length)) {
      throw new Error("Invalid team sync response.");
    }
    for (const id of ids.slice(0, result.accepted)) accepted.add(id);
    plan.seats = result.seats;
    if (plan.seats) break;
  }
  plan.checked = Date.now();
  return accepted;
}

export async function checkTeamSync(s: Session, team: string, pending: Thread[], shared: Set<string>): Promise<SyncPlan> {
  const plan = planOf(s, team);
  const entries = pending.flatMap((t) => t.pendingTeamSends ?? []);
  const count = entries.filter((e) => !e.reserved).length;
  const stale = Date.now() - plan.checked >= (plan.seats ? retry : 300_000);
  const changed = count !== plan.pending;
  // A paused team's timer is read-only. No transcript or ID resubmission until the plan changes.
  if (stale && (!count || (plan.seats && !changed))) {
    plan.seats = ok(await s.client.rpc("team_sync_limit", { org: team }));
    plan.checked = Date.now();
  }
  const accepted = count && (!plan.seats || changed) ? await admit(s, team, pending, plan) : new Set<string>();
  plan.pending = count - accepted.size;
  for (const entry of entries) if (entry.reserved) accepted.add(entry.id);
  if (!plan.seats) plan.prompted = 0;
  if (s.current === team && unsynced(pending, shared, accepted)) promptLimit(s, team, plan);
  return { seats: plan.seats, accepted };
}

function promptLimit(s: Session, team: string, plan: Plan) {
  if (!plan.pending || plan.prompted === plan.seats) return;
  const paused = s.teams.find((t) => t.id === team);
  if (!paused) return;
  plan.prompted = plan.seats;
  emit("cloud:team-limit", { seats: plan.seats, team: paused });
}

// Private sends, the tenth message itself and repeated background sync passes don't open a dialog.
function unsynced(pending: Thread[], shared: Set<string>, accepted: Set<string>) {
  return pending.some((t) => shared.has(t.id) && t.pendingTeamSends?.some(({ id }) => !accepted.has(id)));
}

/** Clear only IDs in the checked snapshot. A concurrent local send must survive the acknowledgment. */
export async function acknowledgeSends(threads: Thread[], accepted: Set<string>) {
  for (const thread of threads) {
    if (!thread.pendingTeamSends?.some(({ id }) => accepted.has(id))) continue;
    await store.update(thread.id, (now) => {
      if (now.teamId !== thread.teamId || !now.pendingTeamSends) return;
      now.pendingTeamSends = now.pendingTeamSends.filter(({ id }) => !accepted.has(id));
      if (!now.pendingTeamSends.length) delete now.pendingTeamSends;
    });
  }
}
