import { shell } from "electron";
import { isHiddenChat, type MemoryScope, type ProjectMemory, type Thread } from "../shared/types";
import { ok } from "./account";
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
    throw new Error("Publish memories from the main task chat.");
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

type Revision = Pick<ProjectMemory, "id" | "version">;
type Text = Pick<ProjectMemory, "name" | "content">;
type Change = { text: Text; previous?: Revision; source: string };

/** Match revisions to the same author, project and source task, including when another device wrote first. */
async function save(project: MemoryProject, { text, previous, source }: Change): Promise<void> {
  check(project);
  const { session, team, id } = project;
  const table = session.client.from("memories");
  const author = session.me.id;
  const value = fields(text.name, text.content);
  const write = previous
    ? table.update(value).eq("org_id", team).eq("project_id", id).eq("created_by", author)
        .eq("id", previous.id).eq("version", previous.version)
        .eq("origin", "automatic").eq("source_task_id", source)
    : table.insert({ ...value, origin: "automatic", org_id: team, project_id: id, created_by: author, source_task_id: source });
  const result = await write.select("id").maybeSingle();
  check(project);
  memoryChanged(project);
  if (!ok(result)) throw new Error(CONFLICT);
}

async function enabled(project: MemoryProject): Promise<boolean> {
  check(project);
  const { session, team, id } = project;
  const pref = ok(await session.client.from("memory_preferences").select("project_id")
    .eq("project_id", id).eq("org_id", team).eq("user_id", session.me.id).maybeSingle());
  check(project);
  return !!pref;
}

async function setAutomatic(scope: MemoryScope, on: boolean): Promise<void> {
  const project = await resolve(scope);
  const { session, team, id } = project;
  const prefs = session.client.from("memory_preferences");
  if (on) {
    const result = await prefs.insert({ org_id: team, project_id: id, user_id: session.me.id });
    if (result.error?.code !== "23505") ok(result);
  } else ok(await prefs.delete().eq("project_id", id).eq("org_id", team).eq("user_id", session.me.id));
  check(project);
}

export const memoryHandlers = {
  viewMemories: async (scope) => {
    const project = await resolve(scope);
    const folder = await viewMemoryFolder(project);
    check(project);
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
  },
  automaticMemoriesEnabled: async (scope) => enabled(await resolve(scope)),
  setAutomaticMemories: setAutomatic,
} satisfies Partial<Handlers>;

export async function memoriesForThread(threadId: string) {
  return read(await forThread(threadId, "read"));
}

/** Re-check the task, team and opt-in after the model returns. RLS also checks the source and preference at write time. */
export async function automaticMemories(threadId: string) {
  const project = await forThread(threadId, "automatic");
  if (!await enabled(project)) return null;
  const rows = await read(project);
  return {
    rows,
    save: async (name: string, content: string, previous?: ProjectMemory) => {
      const current = await forThread(threadId, "automatic");
      check(project);
      if (current.id !== project.id || !await enabled(project)) return;
      if (previous && (!previous.mine || previous.origin !== "automatic" || previous.sourceTaskId !== threadId)) return;
      await save(project, { source: threadId, text: { name, content }, ...(previous && { previous }) });
    },
  };
}
