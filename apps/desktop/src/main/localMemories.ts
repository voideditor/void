import { randomUUID } from "node:crypto";
import path from "node:path";
import type { ProjectMemory } from "../shared/types";
import { store } from "./data";
import { asFileName, syncFolder, unique } from "./folderSync";
import { oneAtATime } from "./layout";
import { jsonFile } from "./store";

/**
 * Memories kept on this Mac (docs/design.md, Memories), by their project's id here: a project's while it's on no team this Mac
 * shares with (the user's call, Dec 20: "everything (memories, skills, chats) should be local until the user joins/creates a
 * team"). The source task id stays local: it tells the Share preview and cloudSync.ts which memories go up with a
 * session. One whose session doesn't (archived first, say) stays here, and the project's agents still get it.
 */
export interface LocalMemory {
  id: string;
  name: string;
  content: string;
  origin: ProjectMemory["origin"];
  sourceTaskId: string | null;
  version: number;
  createdAt: number;
  updatedAt: number;
}

type Saved = Record<string, LocalMemory[]>;
let made: ReturnType<typeof jsonFile<Saved>> | null = null;
/** local/memories.json, made as it's first used (not as this loads). */
const file = () => (made ??= jsonFile<Saved>(() => path.join(store.dir, "local", "memories.json"), () => ({})));
const disk = oneAtATime();
/** As it was last read or written: only this module writes it, and the sync asks of it every round (cloudSync.ts memoriesUp). */
let kept: Promise<Saved> | null = null;
const rewrite = (edit: (all: Saved) => Saved) => {
  const changed = file().change(edit);
  kept = changed.catch(() => file().read());
  return changed;
};

export const localMemories = async (projectId: string): Promise<LocalMemory[]> => (await (kept ??= file().read()))[projectId] ?? [];

/** As the app shows one: yours, made here. */
export function shownMemory(memory: LocalMemory, me: { id: string; name: string } | null): ProjectMemory {
  const { id, name, content, origin, sourceTaskId, version, createdAt, updatedAt } = memory;
  return { id, name, content, origin, sourceTaskId, version, createdAt, updatedAt, author: me?.name ?? "You", createdBy: me?.id ?? "", mine: true };
}

/** Serialize the name and version checks with the edit so simultaneous agents can't overwrite one another. */
export async function saveLocalMemory(projectId: string, source: string, text: Pick<LocalMemory, "name" | "content">, previous?: ProjectMemory): Promise<LocalMemory | null> {
  let saved: LocalMemory | null = null;
  await rewrite((all) => {
    const list = [...(all[projectId] ?? [])];
    if (list.some((m) => m.id !== previous?.id && m.name.toLowerCase() === text.name.toLowerCase())) return all;
    const now = Date.now();
    if (previous) {
      const at = list.findIndex((m) => m.id === previous.id && m.version === previous.version);
      const before = list[at];
      if (!before) return all;
      saved = { ...before, ...text, version: before.version + 1, updatedAt: now };
      list[at] = saved;
    } else {
      saved = { id: `local-${randomUUID()}`, ...text, origin: "manual", sourceTaskId: source, version: 1, createdAt: now, updatedAt: now };
      list.push(saved);
    }
    return { ...all, [projectId]: list };
  });
  return saved;
}

/**
 * Notes brought over from another app (imports/memories.ts), as the project's own memories here, from no session of its: each but
 * those whose name one has already. How many were added.
 */
export async function importLocalMemories(projectId: string, notes: Pick<LocalMemory, "name" | "content">[]): Promise<number> {
  let added = 0;
  await rewrite((all) => {
    const list = [...(all[projectId] ?? [])];
    const taken = new Set(list.map((m) => m.name.toLowerCase()));
    const now = Date.now();
    for (const note of notes) {
      if (taken.has(note.name.toLowerCase())) continue;
      taken.add(note.name.toLowerCase());
      list.push({ id: `local-${randomUUID()}`, ...note, origin: "manual", sourceTaskId: null, version: 1, createdAt: now, updatedAt: now });
      added++;
    }
    return added ? { ...all, [projectId]: list } : all;
  });
  return added;
}

/** The names of a project's memories kept here, lowercased: those a note brought over needn't come again. */
export const localMemoryNames = async (projectId: string): Promise<Set<string>> => new Set((await localMemories(projectId)).map((m) => m.name.toLowerCase()));

/** Removed by the agent or sent to the team. Keep any version edited while the request was in flight. */
export async function dropLocalMemories(projectId: string, versions: ReadonlyMap<string, number>): Promise<boolean> {
  if (!versions.size) return false;
  let removed = false;
  await rewrite((all) => {
    const list = all[projectId] ?? [];
    const kept = list.filter((m) => versions.get(m.id) !== m.version);
    removed = kept.length !== list.length;
    const next = { ...all };
    if (kept.length) next[projectId] = kept;
    else delete next[projectId];
    return next;
  });
  return removed;
}

const README = "Project memories · Kept on this computer by Void: your agents' memories in this project, one file each. Local edits are overwritten.\n";

/** Its folder (View memories), made what its memories are: their files, named for them. */
export async function localMemoryFolder(projectId: string, rows: ProjectMemory[]): Promise<string> {
  if (!/^[a-zA-Z0-9-]+$/.test(projectId)) throw new Error("Invalid memory folder.");
  const folder = path.join(store.dir, "memories", "local", projectId);
  const files = new Map([["README.md", README]]);
  const taken = new Set(["readme"]);
  for (const row of rows) {
    files.set(`${unique(asFileName(row.name, "Memory"), taken)}.md`, `# ${row.name}\n\n${row.origin} · ${new Date(row.updatedAt).toISOString()}\n\n${row.content}\n`);
  }
  await disk(() => syncFolder(folder, files));
  return folder;
}
