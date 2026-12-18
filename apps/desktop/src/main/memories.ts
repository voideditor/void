import { shell } from "electron";
import { isHiddenChat, type MemoryScope, type MemorySettings, type ProjectMemory, type Thread } from "../shared/types";
import { ok } from "./account";
import { save as saveSettings, saved, type SavedSettings } from "./chatSettings";
import { cloudSession } from "./cloud";
import { store } from "./data";
import type { Handlers } from "./ipc";
import { cachedMemories, memoryChanged, viewMemoryFolder, type MemoryProject } from "./memoryCache";
import { rowOf } from "./teamProjects";

const SCOPE_CHANGED = "Connect to the team that owns this project to use its memories.";
const CONFLICT = "This memory changed or was removed. Read the latest version and try again.";

function check({ session, team }: MemoryProject): void {
  if (session !== cloudSession() || session.current !== team || !session.teams.some((t) => t.id === team)) throw new Error(SCOPE_CHANGED);
}

/** Resolve the same shared project for a local checkout and its remote-only sidebar entry. Never create one on read. */
async function resolve({ projectId, userId, teamId }: MemoryScope): Promise<MemoryProject> {
  const session = cloudSession();
  if (!session || session.me.id !== userId || session.current !== teamId) throw new Error(SCOPE_CHANGED);
  const { row } = await rowOf(teamId, projectId);
  if (!row) throw new Error("Memories are available for projects on your team’s list with a GitHub repository.");
  const project = { session, team: teamId, id: row.id };
  check(project);
  return project;
}

function requireSharedTask(thread: Thread, user: string): void {
  if (thread.parentId || thread.taskId || thread.role || thread.readOnly || thread.archivedAt || thread.unassigned) {
    throw new Error("Publish memories from the session's main chat.");
  }
  if (thread.visibility !== "shared" || thread.creator?.id !== user) throw new Error(SCOPE_CHANGED);
}

/** Resolve exclusively from the saved chat. A team switch must never move a tool call to a different team's project. */
async function forThread(threadId: string, access: "read" | "automatic"): Promise<MemoryProject> {
  const session = cloudSession();
  const thread = await store.thread(threadId);
  if (!session || session !== cloudSession() || !thread?.teamId || !thread.projectId || isHiddenChat(thread)) throw new Error(SCOPE_CHANGED);
  if (thread.creator && thread.creator.id !== session.me.id) throw new Error(SCOPE_CHANGED);
  if (access === "automatic") requireSharedTask(thread, session.me.id);
  return resolve({ userId: session.me.id, teamId: thread.teamId, projectId: thread.projectId });
}

async function read(project: MemoryProject): Promise<ProjectMemory[]> {
  check(project);
  const rows = await cachedMemories(project);
  check(project);
  return rows;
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

/** The server requires a write grant for this account and project. Create it only when extraction is enabled here. */
async function optIn(project: MemoryProject): Promise<void> {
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

/** Use the shared project id so attaching or detaching a folder keeps this account's overrides. */
const keyOf = ({ session, team, id }: MemoryProject) => [session.me.id, team, id].join("/");
const defaults = (settings?: MemorySettings) => ({ enabled: true, model: null, ...settings });
const overrides = ({ memories }: SavedSettings, project: MemoryProject) => memories?.projects?.[keyOf(project)] ?? {};

async function preferences(project: MemoryProject) {
  const settings = await saved();
  check(project);
  return { ...defaults(settings.memories?.defaults), ...overrides(settings, project) };
}

async function setMemorySettings(scope: MemoryScope | null, value: MemorySettings): Promise<MemorySettings> {
  const project = scope && await resolve(scope);
  const { enabled, model } = value;
  if (enabled !== undefined && typeof enabled !== "boolean") throw new Error("Invalid memory setting.");
  if (model != null) {
    const current = await saved();
    const previous = project ? overrides(current, project) : defaults(current.memories?.defaults);
    if (previous.model !== model) {
      const { aiSettings } = await import("./ai.js");
      if (!(await aiSettings()).models.some((m) => m.id === model)) throw new Error("Unknown memory model.");
    }
  }
  const next = { ...(enabled !== undefined && { enabled }), ...(model !== undefined && { model }) };
  await saveSettings(({ memories }) => {
    if (!project) return { memories: { ...memories, defaults: next } };
    check(project);
    const projects = { ...memories?.projects };
    if (enabled === undefined && model === undefined) delete projects[keyOf(project)];
    else projects[keyOf(project)] = next;
    return { memories: { ...memories, projects } };
  });
  return project ? next : defaults(next);
}

export const memoryHandlers = {
  getMemorySettings: async (scope) => {
    const project = scope && await resolve(scope);
    const settings = await saved();
    if (!project) return defaults(settings.memories?.defaults);
    check(project);
    return overrides(settings, project);
  },
  setMemorySettings,
  viewMemories: async (scope) => {
    const project = await resolve(scope);
    const folder = await viewMemoryFolder(project);
    check(project);
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
  },
} satisfies Partial<Handlers>;

export async function memoriesForThread(threadId: string) {
  return read(await forThread(threadId, "read"));
}

/** Re-check the task and team after the model returns. RLS also checks the source and preference at write time. */
export async function automaticMemories(threadId: string) {
  const project = await forThread(threadId, "automatic");
  const { enabled, model } = await preferences(project);
  if (!enabled) return null;
  await optIn(project);
  const rows = await read(project);
  const stillEnabled = async () => {
    const current = await preferences(project);
    return current.enabled && current.model === model;
  };
  return {
    rows,
    model,
    stillEnabled,
    save: async (change: MemoryChange) => {
      const current = await forThread(threadId, "automatic");
      check(project);
      if (current.id !== project.id || !(await stillEnabled())) return;
      if ("previous" in change) {
        const { previous } = change;
        if (!previous.mine || previous.origin !== "automatic" || previous.sourceTaskId !== threadId) return;
      }
      await save(project, threadId, change);
    },
  };
}
