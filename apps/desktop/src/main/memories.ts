import { shell } from "electron";
import { isHiddenChat, NO_PROJECT, type MemoryScope, type MemorySettings, type ProjectMemory, type Thread } from "../shared/types";
import { ok } from "./account";
import { save as saveSettings, saved, type SavedSettings } from "./chatSettings";
import { cloudSession, cloudState } from "./cloud";
import { store } from "./data";
import type { Handlers } from "./ipc";
import { dropLocalMemories, localMemories, localMemoryFolder, saveLocalMemory, shownMemory } from "./localMemories";
import { cachedMemories, memoryChanged, viewMemoryFolder, type MemoryProject } from "./memoryCache";
import type { Session } from "./cloudSync";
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

function requireMainChat(thread: Thread, user: string | null, local: boolean): void {
  if (thread.parentId || thread.taskId || thread.role || thread.readOnly || thread.archivedAt || thread.unassigned) {
    throw new Error("Publish memories from the session's main chat.");
  }
  // Never a Just me session's: kept from the team, and from memories too.
  if (thread.visibility !== "shared" || (local ? !!thread.creator && thread.creator.id !== user : thread.creator?.id !== user)) throw new Error(SCOPE_CHANGED);
}

/**
 * Resolve exclusively from the saved chat. A team switch must never move a tool call to a different team's project. A session
 * of the team shown, in a project on its list: the team's; one of no team (this Mac's alone), or in a project not on the
 * list (no GitHub repository): this Mac's; another team's: none.
 */
async function forThread(threadId: string, access: "read" | "automatic"): Promise<Place> {
  const { thread, projectId, me } = await sessionOf(threadId);
  const session = cloudSession();
  // The team's only once this computer shares with it (sharing.ts); till then, this computer's.
  const listed = !!session && sharesWith(session, thread.teamId) && !!(await rowOf(thread.teamId ?? "", projectId)).row;
  if (access === "automatic") requireMainChat(thread, me, !listed);
  if (!session || !listed) return localPlace(projectId);
  return { team: await resolve(projectId, session.me.id, session.current ?? ""), here: projectId };
}

/** A session that has memories: in a project (not No project), not hidden, this account's, of no team or the team shown. */
async function sessionOf(threadId: string): Promise<{ thread: Thread; projectId: string; me: string | null }> {
  const session = cloudSession();
  const thread = await store.thread(threadId);
  const projectId = thread?.projectId;
  if (!thread || !projectId || projectId === NO_PROJECT || isHiddenChat(thread)) throw new Error(SCOPE_CHANGED);
  const me = session?.me.id ?? cloudState().me?.id ?? null;
  if (thread.creator && thread.creator.id !== me) throw new Error(SCOPE_CHANGED);
  // Another team's session (or the team's, out of reach): none.
  if (thread.teamId && session?.current !== thread.teamId) throw new Error(SCOPE_CHANGED);
  return { thread, projectId, me };
}

const normalized = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

/** Its memories: the team's and, after them, this Mac's that couldn't go up with their sessions (but those the team has too). */
async function read(place: Place): Promise<ProjectMemory[]> {
  const me = cloudSession()?.me ?? cloudState().me;
  if ("local" in place) return (await localMemories(place.local)).map((m) => shownMemory(m, me));
  check(place.team);
  const rows = await cachedMemories(place.team);
  check(place.team);
  const known = new Set(rows.map((row) => `${normalized(row.name)}\n${normalized(row.content)}`));
  const here = (await localMemories(place.here)).filter((m) => !known.has(`${normalized(m.name)}\n${normalized(m.content)}`));
  return [...rows, ...here.map((m) => shownMemory(m, me))];
}

function fields(name: string, content: string) {
  if (!name.trim() || name.trim().length > 120 || /[\p{Cc}\u2028\u2029]/u.test(name)) {
    throw new Error("Use a name of 1 to 120 characters on a single line.");
  }
  if (!content.trim() || content.trim().length > 8000) throw new Error("Use 1 to 8,000 characters for the memory.");
  return { name: name.trim(), content: content.trim() };
}

type Text = Pick<ProjectMemory, "name" | "content">;
export type MemoryChange = { add: Text[] } | { previous: ProjectMemory; content: string };

/** Insert new topics together. Each revision must still match its original author, task and version. */
async function save(project: MemoryProject, source: string, change: MemoryChange): Promise<void> {
  check(project);
  const { session, team, id } = project;
  const table = session.client.from("memories");
  const author = session.me.id;
  const write = "add" in change
    ? table.insert(change.add.map(({ name, content }) => ({
        ...fields(name, content), origin: "automatic" as const, org_id: team, project_id: id, created_by: author, source_task_id: source,
      })))
    : table.update(fields(change.previous.name, change.content)).eq("org_id", team).eq("project_id", id).eq("created_by", author)
        .eq("id", change.previous.id).eq("version", change.previous.version)
        .eq("origin", "automatic").eq("source_task_id", source);
  const result = await write.select("id");
  check(project);
  memoryChanged(project);
  if (ok(result).length !== ("add" in change ? change.add.length : 1)) throw new Error(CONFLICT);
}

/** One saved here: new ones, or one of this Mac's revised. */
async function saveHere(projectId: string, source: string, change: MemoryChange): Promise<void> {
  const local = "add" in change
    ? { add: change.add.map(({ name, content }) => fields(name, content)) }
    : { id: change.previous.id, version: change.previous.version, content: fields(change.previous.name, change.content).content };
  if (!(await saveLocalMemory(projectId, source, local))) throw new Error(CONFLICT);
}

/** The server requires a write grant for this account and project. Create it only when extraction is enabled here. */
export async function optIn(project: MemoryProject): Promise<void> {
  check(project);
  const { session, team, id } = project;
  const pref = ok(await session.client.from("memory_preferences").select("project_id")
    .eq("project_id", id).eq("org_id", team).eq("user_id", session.me.id).maybeSingle());
  check(project);
  if (pref) return;
  const result = await session.client.from("memory_preferences").insert({ org_id: team, project_id: id, user_id: session.me.id });
  if (result.error?.code !== "23505") ok(result);
  check(project);
}

/** Use the shared project id so attaching or detaching a folder keeps this account's overrides; a project of this Mac's, its id here. */
const keyOf = (place: Place) => ("local" in place ? `local/${place.local}` : [place.team.session.me.id, place.team.team, place.team.id].join("/"));
const defaults = (settings?: MemorySettings) => ({ enabled: true, model: null, ...settings });
const overrides = ({ memories }: SavedSettings, place: Place) => memories?.projects?.[keyOf(place)] ?? {};
const checkPlace = (place: Place) => "team" in place && check(place.team);

async function preferences(place: Place) {
  const settings = await saved();
  checkPlace(place);
  return { ...defaults(settings.memories?.defaults), ...overrides(settings, place) };
}

async function setMemorySettings(scope: MemoryScope | null, value: MemorySettings): Promise<MemorySettings> {
  const place = scope && await placeOf(scope);
  const { enabled, model } = value;
  if (enabled !== undefined && typeof enabled !== "boolean") throw new Error("Invalid memory setting.");
  if (model != null) {
    const current = await saved();
    const previous = place ? overrides(current, place) : defaults(current.memories?.defaults);
    if (previous.model !== model) {
      const { aiSettings } = await import("./ai.js");
      if (!(await aiSettings()).models.some((m) => m.id === model)) throw new Error("Unknown memory model.");
    }
  }
  const next = { ...(enabled !== undefined && { enabled }), ...(model !== undefined && { model }) };
  await saveSettings(({ memories }) => {
    if (!place) return { memories: { ...memories, defaults: next } };
    checkPlace(place);
    const projects = { ...memories?.projects };
    if (enabled === undefined && model === undefined) delete projects[keyOf(place)];
    else projects[keyOf(place)] = next;
    return { memories: { ...memories, projects } };
  });
  return place ? next : defaults(next);
}

export const memoryHandlers = {
  getMemorySettings: async (scope) => {
    const place = scope && await placeOf(scope);
    const settings = await saved();
    if (!place) return defaults(settings.memories?.defaults);
    checkPlace(place);
    return overrides(settings, place);
  },
  setMemorySettings,
  viewMemories: async (scope) => {
    const place = await placeOf(scope);
    const folder = "local" in place ? await localMemoryFolder(place.local, await read(place)) : await viewMemoryFolder(place.team);
    checkPlace(place);
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
  },
} satisfies Partial<Handlers>;

export async function memoriesForThread(threadId: string) {
  return read(await forThread(threadId, "read"));
}

const samePlace = (a: Place, b: Place) => keyOf(a) === keyOf(b);

/**
 * This Mac's memories from a session, made while its project was on no team's list, up with it now it's on the team's server
 * (cloudSync.ts sendTask: the server takes a memory only from a session it has), each gone from here once it's there; one whose
 * name the account has in the project already stays here.
 */
export async function moveUp(s: Session, { team, id, here }: { team: string; id: string; here: string }, source: string): Promise<void> {
  const mine = (await localMemories(here)).filter((m) => m.sourceTaskId === source);
  if (!mine.length) return;
  const project = { session: s, team, id };
  await optIn(project);
  const up = new Set<string>();
  for (const memory of mine) {
    check(project);
    const row = { ...fields(memory.name, memory.content), origin: "automatic" as const, org_id: team, project_id: id, created_by: s.me.id, source_task_id: source };
    const result = await s.client.from("memories").insert(row).select("id");
    if (result.error?.code === "23505") continue;
    ok(result);
    up.add(memory.id);
  }
  await dropLocalMemories(here, up);
  if (up.size) memoryChanged(project);
}

/** Re-check the task and team after the model returns. RLS also checks the source and preference at write time. */
export async function automaticMemories(threadId: string) {
  const place = await forThread(threadId, "automatic");
  const { enabled, model } = await preferences(place);
  if (!enabled) return null;
  if ("team" in place) await optIn(place.team);
  const rows = await read(place);
  const stillEnabled = async () => {
    const current = await preferences(place);
    return current.enabled && current.model === model;
  };
  return {
    rows,
    model,
    stillEnabled,
    save: async (change: MemoryChange) => {
      const current = await forThread(threadId, "automatic");
      checkPlace(place);
      if (!samePlace(current, place) || !(await stillEnabled())) return;
      if ("previous" in change) {
        const { previous } = change;
        if (!previous.mine || previous.origin !== "automatic" || previous.sourceTaskId !== threadId) return;
      }
      // One of this Mac's (its project's own, or one that couldn't go up), revised here.
      if ("local" in place) await saveHere(place.local, threadId, change);
      else if ("previous" in change && change.previous.id.startsWith("local-")) await saveHere(place.here, threadId, change);
      else await save(place.team, threadId, change);
    },
  };
}
