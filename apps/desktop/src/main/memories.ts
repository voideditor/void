import { shell } from "electron";
import { isHiddenChat, NO_PROJECT, type MemoryScope, type ProjectMemory } from "../shared/types";
import { ok } from "./account";
import { cloudSession, cloudState } from "./cloud";
import type { Session } from "./cloudSync";
import { store } from "./data";
import type { Handlers } from "./ipc";
import { dropLocalMemories, localMemories, localMemoryFolder, saveLocalMemory, shownMemory } from "./localMemories";
import { cachedMemories, memoryChanged, viewMemoryFolder, type MemoryProject } from "./memoryCache";
import { memorySource } from "./memorySource";
import { sharesWith } from "./sharesWith";
import { rowOf } from "./teamProjects";

const SCOPE_CHANGED = "Connect to the team that owns this project to use its memories.";
const CONFLICT = "This memory changed or was removed. Read the latest version and try again.";

/**
 * Where a project's memories are: its team's server (a project on the list of the team shown: `team`, with `here`, its id on
 * this Mac, whose memories that couldn't go up are still its), or this Mac alone (`local`, its id here: sharing.ts).
 */
type Place = { team: MemoryProject; here: string } | { local: string };

function check({ session, team }: MemoryProject): void {
  if (session !== cloudSession() || session.current !== team || !sharesWith(session, team)) throw new Error(SCOPE_CHANGED);
}

/** Resolve the same shared project for a local checkout and its remote-only sidebar entry. Never create one on read. */
async function resolve(projectId: string, userId: string, teamId: string): Promise<MemoryProject> {
  const session = cloudSession();
  if (!session || session.me.id !== userId || session.current !== teamId) throw new Error(SCOPE_CHANGED);
  const { row } = await rowOf(teamId, projectId);
  if (!row) throw new Error("Memories are available for projects on your team’s list with a GitHub repository.");
  const project = { session, team: teamId, id: row.id };
  check(project);
  return project;
}

/** A project here, its memories this Mac's: one in its list, with a folder or not (not No project, which has none). */
async function localPlace(projectId: string): Promise<Place> {
  const project = (await store.projects()).find((p) => p.id === projectId && !p.removedAt);
  if (!project || project.id === NO_PROJECT) throw new Error("This project has no memories.");
  return { local: project.id };
}

const placeOf = async (scope: MemoryScope): Promise<Place> =>
  scope.teamId === null ? localPlace(scope.projectId) : { team: await resolve(scope.projectId, scope.userId, scope.teamId), here: scope.projectId };

/** Resolve from the saved chat, never the currently selected project. */
async function sessionOf(threadId: string) {
  const session = cloudSession();
  const thread = await store.thread(threadId);
  const projectId = thread?.projectId;
  if (!thread || !projectId || projectId === NO_PROJECT || isHiddenChat(thread)) throw new Error(SCOPE_CHANGED);
  if (thread.creator && thread.creator.id !== account()?.id) throw new Error(SCOPE_CHANGED);
  if (thread.teamId && session?.current !== thread.teamId) throw new Error(SCOPE_CHANGED);
  return { session, thread, projectId };
}

/** No team, sharing off, or unlisted: local only. */
async function forThread(threadId: string, expectedTeam?: string | null) {
  const { session, thread, projectId } = await sessionOf(threadId);
  const team = sharesWith(session, thread.teamId) ? thread.teamId : null;
  if (expectedTeam !== undefined && expectedTeam !== team) throw new Error(SCOPE_CHANGED);
  let place: Place;
  if (team && session && (await rowOf(team, projectId)).row) {
    place = { team: await resolve(projectId, session.me.id, team), here: projectId };
  } else {
    place = await localPlace(projectId);
  }
  if (session !== cloudSession()) throw new Error(SCOPE_CHANGED);
  return { thread, place };
}

const normalized = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const account = () => cloudSession()?.me ?? cloudState().me;

/** Its memories: the team's and, after them, this Mac's that couldn't go up with their sessions (but those the team has too). */
async function read(place: Place): Promise<ProjectMemory[]> {
  const me = account();
  if ("local" in place) return (await localMemories(place.local)).map((m) => shownMemory(m, me));
  check(place.team);
  const rows = await cachedMemories(place.team);
  const known = new Set(rows.map((row) => `${normalized(row.name)}\n${normalized(row.content)}`));
  const here = (await localMemories(place.here)).filter((m) => !known.has(`${normalized(m.name)}\n${normalized(m.content)}`));
  check(place.team);
  return [...rows, ...here.map((m) => shownMemory(m, me))];
}

function fields(name: string, content: string) {
  if (!name.trim() || name.trim().length > 120 || /[\p{Cc}\u2028\u2029]/u.test(name)) {
    throw new Error("Use a name of 1 to 120 characters on a single line.");
  }
  if (!content.trim() || content.trim().length > 8000) throw new Error("Use 1 to 8,000 characters for the memory.");
  return { name: name.trim(), content: content.trim() };
}

/** A new topic, or a revision of one of your own (by id, at the version you read). */
export type MemoryWrite = { name: string; content: string } | { id: string; name?: string; content: string };

export const memoryHandlers = {
  viewMemories: async (scope) => {
    const place = await placeOf(scope);
    const folder = "local" in place ? await localMemoryFolder(place.local, await read(place)) : await viewMemoryFolder(place.team);
    if ("team" in place) check(place.team);
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
  },
} satisfies Partial<Handlers>;

export async function memoriesForThread(threadId: string) {
  return read((await forThread(threadId)).place);
}

/**
 * A task's local memories move with it when shared. Only the local store needs the source id, not the server. One named as
 * another of yours there is stays here, and once the rest are up that's thrown, so cloudSync.ts doesn't ask again every round.
 */
export async function moveUp(s: Session, { team, id, here }: { team: string; id: string; here: string }, source: string): Promise<void> {
  const mine = (await localMemories(here)).filter((m) => m.sourceTaskId === source);
  if (!mine.length) return;
  const project = { session: s, team, id };
  const up = new Map<string, number>();
  let taken: Parameters<typeof ok>[0] | undefined;
  for (const memory of mine) {
    check(project);
    const row = { ...fields(memory.name, memory.content), origin: "manual" as const, org_id: team, project_id: id, created_by: s.me.id, source_task_id: null };
    const result = await s.client.from("memories").insert(row).select("id");
    if (result.error?.code === "23505") taken = result;
    else if (ok(result).length) up.set(memory.id, memory.version);
  }
  await dropLocalMemories(here, up);
  if (up.size) memoryChanged(project);
  if (taken) ok(taken);
}

/** A private task may read memories, but neither it nor one of its agents can contribute to them. */
async function writable(threadId: string, expectedTeam?: string | null) {
  const { thread, place } = await forThread(threadId, expectedTeam);
  const source = await memorySource(thread, store);
  if (!source || ("team" in place && thread.creator?.id !== place.team.session.me.id)) throw new Error(SCOPE_CHANGED);
  return { place, source, rows: await read(place) };
}

/** One of this account's memories in the chat's project, as last read. */
function ownMemory(rows: ProjectMemory[], id: string, doing: string): ProjectMemory {
  const row = rows.find((m) => m.id === id);
  if (!row) throw new Error("No memory with that id in this project.");
  if (!row.mine) throw new Error(`You can only ${doing} your own memories.`);
  return row;
}

/** RLS also checks the author and that the project is still shared and on the team's list. */
export async function writeMemory(threadId: string, change: MemoryWrite, expectedTeam?: string | null): Promise<ProjectMemory> {
  const { place, source, rows } = await writable(threadId, expectedTeam);
  const previous = "id" in change ? ownMemory(rows, change.id, "revise") : undefined;
  const next = fields(change.name ?? previous?.name ?? "", change.content);
  const taken = rows.find((row) => row.mine && row.id !== previous?.id && row.name.toLowerCase() === next.name.toLowerCase());
  if (taken) throw new Error(`You already have a memory named "${taken.name}" (id ${taken.id}). Revise it with update_memory instead.`);
  if ("local" in place || previous?.id.startsWith("local-")) {
    const saved = await saveLocalMemory("local" in place ? place.local : place.here, source, next, previous);
    if (!saved) throw new Error(CONFLICT);
    return shownMemory(saved, account());
  }
  check(place.team);
  const { session, team, id } = place.team;
  const table = session.client.from("memories");
  const write = previous
    ? table.update(next).eq("org_id", team).eq("project_id", id).eq("created_by", session.me.id).eq("id", previous.id).eq("version", previous.version)
    : table.insert({ ...next, origin: "manual", org_id: team, project_id: id, created_by: session.me.id, source_task_id: null });
  const result = await write.select("id");
  check(place.team);
  memoryChanged(place.team);
  const [saved] = ok(result);
  if (!saved) throw new Error(CONFLICT);
  const fresh = (await read(place)).find((row) => row.id === saved.id);
  if (!fresh) throw new Error(CONFLICT);
  return fresh;
}

/** Delete only the version read, so a newer edit from another of your chats or devices isn't lost unseen. */
export async function deleteMemory(threadId: string, memoryId: string, expectedTeam?: string | null): Promise<ProjectMemory> {
  const { place, rows } = await writable(threadId, expectedTeam);
  const row = ownMemory(rows, memoryId, "delete");
  if ("local" in place || row.id.startsWith("local-")) {
    const removed = await dropLocalMemories("local" in place ? place.local : place.here, new Map([[row.id, row.version]]));
    if (!removed) throw new Error(CONFLICT);
    return row;
  }
  check(place.team);
  const { session, team, id } = place.team;
  const result = await session.client.from("memories").delete().eq("org_id", team).eq("project_id", id)
    .eq("created_by", session.me.id).eq("id", row.id).eq("version", row.version).select("id");
  check(place.team);
  memoryChanged(place.team);
  if (!ok(result).length) throw new Error(CONFLICT);
  return row;
}
