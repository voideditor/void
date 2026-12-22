import { shell } from "electron";
import { isHiddenChat, type MemoryScope, type ProjectMemory } from "../shared/types";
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

/** Resolve exclusively from the saved chat. A team switch must never move a tool call to a different team's project. */
async function forThread(threadId: string): Promise<MemoryProject> {
  const session = cloudSession();
  const thread = await store.thread(threadId);
  if (!session || session !== cloudSession() || !thread?.teamId || !thread.projectId || isHiddenChat(thread)) throw new Error(SCOPE_CHANGED);
  if (thread.creator && thread.creator.id !== session.me.id) throw new Error(SCOPE_CHANGED);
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

/** A new topic, or a revision of one of your own (by id, at the version you read). */
export type MemoryWrite = { name: string; content: string } | { id: string; name?: string; content: string };

export const memoryHandlers = {
  viewMemories: async (scope) => {
    const project = await resolve(scope);
    const folder = await viewMemoryFolder(project);
    check(project);
    const error = await shell.openPath(folder);
    if (error) throw new Error(error);
  },
} satisfies Partial<Handlers>;

export async function memoriesForThread(threadId: string) {
  return read(await forThread(threadId));
}

/** One of this account's memories in the chat's project, as last read. */
function ownMemory(rows: ProjectMemory[], id: string, doing: string): ProjectMemory {
  const row = rows.find((m) => m.id === id);
  if (!row) throw new Error("No memory with that id in this project.");
  if (!row.mine) throw new Error(`You can only ${doing} your own memories.`);
  return row;
}

/** The agent's own write, as the user: RLS checks the author and that the project is still on the team's list. */
export async function writeMemory(threadId: string, change: MemoryWrite): Promise<ProjectMemory> {
  const project = await forThread(threadId);
  const { session, team, id } = project;
  const table = session.client.from("memories");
  const rows = await read(project);
  let write;
  if ("id" in change) {
    const previous = ownMemory(rows, change.id, "revise");
    write = table.update(fields(change.name ?? previous.name, change.content)).eq("org_id", team).eq("project_id", id)
      .eq("created_by", session.me.id).eq("id", previous.id).eq("version", previous.version);
  } else {
    const next = fields(change.name, change.content);
    const taken = rows.find((row) => row.mine && row.name.toLowerCase() === next.name.toLowerCase());
    if (taken) throw new Error(`You already have a memory named "${taken.name}" (id ${taken.id}). Revise it with update_memory instead.`);
    write = table.insert({ ...next, origin: "manual" as const, org_id: team, project_id: id, created_by: session.me.id });
  }
  const result = await write.select("id");
  check(project);
  memoryChanged(project);
  const [saved] = ok(result);
  if (!saved) throw new Error(CONFLICT);
  const fresh = (await read(project)).find((row) => row.id === saved.id);
  if (!fresh) throw new Error(CONFLICT);
  return fresh;
}

/** Remove one of this account's memories, at the version read, so a newer edit from another of your chats or devices isn't lost unseen. */
export async function deleteMemory(threadId: string, memoryId: string): Promise<ProjectMemory> {
  const project = await forThread(threadId);
  const { session, team, id } = project;
  const row = ownMemory(await read(project), memoryId, "delete");
  const result = await session.client.from("memories").delete().eq("org_id", team).eq("project_id", id)
    .eq("created_by", session.me.id).eq("id", row.id).eq("version", row.version).select("id");
  check(project);
  memoryChanged(project);
  if (!ok(result).length) throw new Error(CONFLICT);
  return row;
}
