import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ProjectMemory } from "../shared/types";
import { ok, type MemoryRow } from "./account";
import type { Session } from "./cloudSync";
import { store } from "./data";
import { oneAtATime } from "./layout";

export interface MemoryProject {
  session: Session;
  team: string;
  id: string;
}

const PAGE = 500;
// Also revalidate access periodically. Offline or disconnected, rely on a fresh database read.
const MAX_AGE = 60_000;
interface Entry {
  reading: Promise<ProjectMemory[]>;
  at: number;
  ids?: Set<string>;
}
interface Watch {
  session: Session;
  team: string;
  channel: RealtimeChannel;
  connected: boolean;
  entries: Map<string, Entry>;
}
let watch: Watch | undefined;
let generation = 0;
const disk = oneAtATime();

/** Only resolved account, org and project ids form paths. Names and bodies are plain text inside a single file. */
function file({ session, team }: Watch, id: string): string {
  const parts = [session.me.id, team, id];
  if (parts.some((key) => !/^[a-zA-Z0-9-]+$/.test(key))) throw new Error("Invalid memory folder.");
  return path.join(store.dir, "memories", ...parts, "Project memories.txt");
}

async function mirror(active: Watch, id: string, rows: ProjectMemory[]) {
  const target = file(active, id);
  const notes = rows.map((row) => [row.name, `${row.author} · ${new Date(row.updatedAt).toISOString()}`, row.content].join("\n"));
  const text = "Project memories · Synced by Void. Local edits are overwritten.\n\n" + (notes.join("\n\n---\n\n") || "No memories yet.") + "\n";
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const tmp = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, text, { mode: 0o600, flag: "wx" });
    await rename(tmp, target);
  } finally {
    await rm(tmp, { force: true });
  }
}

function forget(active: Watch, id: string): void {
  active.entries.delete(id);
  void disk(() => rm(file(active, id), { force: true })).catch(() => console.warn("Couldn't clear local project memories."));
}

export function clearMemoryCache(): void {
  const old = watch;
  watch = undefined;
  if (!old) return;
  for (const id of old.entries.keys()) forget(old, id);
  void old.session.client.removeChannel(old.channel).catch(() => {});
}

export function retainMemoryProjects(session: Session, ids: Set<string>): void {
  if (watch?.session !== session) return;
  for (const id of watch.entries.keys()) if (!ids.has(id)) forget(watch, id);
}

function refresh(active: Watch, id: string): void {
  if (active !== watch || !active.entries.has(id)) return;
  void cachedMemories({ session: active.session, team: active.team, id }, true).catch(() => {});
}

/** Writes invalidate synchronously even when the socket is offline. */
export function memoryChanged({ session, team, id }: MemoryProject): void {
  if (watch?.session === session && watch.team === team) refresh(watch, id);
}

/** Use events as invalidations. Re-read through RLS, including after any reconnect.
 * DELETE events have only the old primary key, and cannot be filtered by team. */
function listen({ session, team }: MemoryProject): Watch {
  if (watch?.session === session && watch.team === team) return watch;
  clearMemoryCache();
  const channel = session.client.channel(`memories:${team}:${++generation}`);
  const active: Watch = { session, team, channel, entries: new Map(), connected: false };
  watch = active;
  const table = { schema: "public", table: "memories", filter: `org_id=eq.${team}` };
  const changed = ({ new: row }: { new: MemoryRow }) => {
    refresh(active, row.project_id);
  };
  channel.on<MemoryRow>("postgres_changes", { ...table, event: "INSERT" }, changed)
    .on<MemoryRow>("postgres_changes", { ...table, event: "UPDATE" }, changed)
    .on<MemoryRow>("postgres_changes", { schema: "public", table: "memories", event: "DELETE" }, ({ old }) => {
      for (const [id, entry] of active.entries) {
        if (!entry.ids || !old.id || entry.ids.has(old.id)) refresh(active, id);
      }
    })
    .subscribe((status) => {
      active.connected = status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED;
      if (active.connected) for (const id of active.entries.keys()) refresh(active, id);
    });
  return active;
}

function asMemory(row: MemoryRow, session: Session, people: Map<string, string>): ProjectMemory {
  const mine = row.created_by === session.me.id;
  return {
    id: row.id, name: row.name, content: row.content, createdBy: row.created_by, mine,
    author: mine ? session.me.name : (people.get(row.created_by) ?? "Former member"),
    version: row.version, createdAt: Date.parse(row.created_at), updatedAt: Date.parse(row.updated_at),
    origin: row.origin, sourceTaskId: row.source_task_id,
  };
}

async function load({ session, team, id }: MemoryProject): Promise<ProjectMemory[]> {
  const { client } = session;
  const rows: MemoryRow[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = ok(await client.from("memories").select("*").eq("project_id", id).eq("org_id", team)
      .order("id").range(offset, offset + PAGE - 1));
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  const people = new Map<string, string>();
  if (rows.some((row) => row.created_by !== session.me.id)) {
    const members = ok(await client.rpc("org_members_of", { org: team }));
    for (const member of members) people.set(member.user_id, member.display_name || member.github_login || "Teammate");
  }
  return rows.map((row) => asMemory(row, session, people)).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

/** Share in-flight reads. If a change arrived during a read, discard that snapshot. */
export async function cachedMemories(project: MemoryProject, refreshNow = false): Promise<ProjectMemory[]> {
  const active = listen(project);
  const { id } = project;
  let force = refreshNow;
  while (watch === active) {
    let entry = active.entries.get(id);
    if (force || !entry || (entry.ids && (!active.connected || Date.now() - entry.at >= MAX_AGE))) {
      force = false;
      const reading = load(project).then(async (rows) => {
        await disk(async () => {
          if (watch === active && active.entries.get(id)?.reading === reading) await mirror(active, id, rows);
        });
        return rows;
      });
      entry = { at: Date.now(), reading };
      active.entries.set(id, entry);
    }
    try {
      const rows = await entry.reading;
      if (!active.entries.has(id)) break;
      if (active.entries.get(id) !== entry) continue;
      entry.ids ??= new Set(rows.map((row) => row.id));
      return rows;
    } catch (error) {
      if (active.entries.get(id) === entry) forget(active, id);
      throw error;
    }
  }
  throw new Error("The active account or team changed. Open the project again.");
}

/** Refresh on demand so View memories also repairs a moved, edited or deleted local copy. */
export async function viewMemoryFolder(project: MemoryProject): Promise<string> {
  await cachedMemories(project, true);
  if (watch?.session !== project.session || watch.team !== project.team) throw new Error("The active team changed.");
  return path.dirname(file(watch, project.id));
}
