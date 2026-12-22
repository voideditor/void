import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { FileUIPart } from "ai";
import { hasSpecTools, isSpecTask, plainChatMessage } from "../shared/newChat";
import { callText, itemIds } from "../shared/spec";
import { NO_PROJECT, type FolderSetting, type GitPermissions, type Thread } from "../shared/types";
import { defaultWorktreeMode, type WorktreeMode } from "../shared/worktreeMode";
import { asAgentChat } from "./agent/plainChatHistory";
import { oneAtATime, serialized } from "./layout";

export interface StoredProject {
  id: string;
  name: string;
  /** A repository's own checkout, or a plain folder; none for a project without one. */
  path?: string;
  /** Disconnecting keeps the GitHub identity. Null marks a disconnected plain folder, absent means never disconnected. */
  detachedRepo?: string | null;
  /** Removed from the app: its chats are kept, and come back if it's added again. */
  removedAt?: number;
  /**
   * The teams it's been put in here (main/teamProjects.ts): one not on GitHub is in those alone; one on GitHub is on each's
   * list in the cloud (and on any list of a team that has its repository). None yet: not sorted into teams, it's in each.
   */
  teams?: string[];
  /** The branch its pull requests go into, picked in its settings (Merge into); none, its repository's default. */
  mergeInto?: string;
  /** What its tasks' Main agents may do with their work, each picked in its settings (main/gitPermissions.ts); none, as at first. */
  gitPermissions?: Partial<GitPermissions>;
}

/** The order the sidebar's lists were dragged into, and what else it keeps. */
export interface Layout {
  projects: string[];
  /** Project id -> worktree paths. */
  worktrees: Record<string, string[]>;
  /** See `AppState.agentTabs`. */
  agentTabs: Record<string, boolean>;
  /** By the path they go back to: their folders moved into .archived beside it (or not, if archived before that moved them). */
  archivedWorktrees: string[];
  /** Branches tasks started: each one's worktree path -> its task's. */
  branches: Record<string, string>;
  /** Worktree path -> the branches it was on before its own, oldest first (Worktree.past). */
  pastBranches: Record<string, string[]>;
}

/** A thread file as older versions wrote it. */
type Earlier = Omit<Thread, "role" | "mode"> & {
  mode?: Thread["mode"] | "legacy";
  /** Subtasks were taken out: one's an agent of its task's now. */
  role?: Thread["role"] | "subtask";
  /** Spec items apart from the chat (those not started yet join it, numbered). */
  spec?: { id: string; text: string; files?: FileUIPart[]; createdAt: number; started?: boolean }[];
  /** Teams were orgs. */
  orgId?: string;
  /** Before chats had roles. */
  reviewer?: boolean;
};

/** Preserve the mode a task was created in, independently of the default for new tasks. */
function restoreMode(rest: Omit<Thread, "mode" | "role">, mode: Earlier["mode"], spec: Earlier["spec"]): Thread {
  if (mode === "spec" || (mode === undefined && (spec?.length || hasSpecTools(rest.messages)))) return { ...rest, mode: "spec" };
  if (mode === "chat") return { ...rest, mode };
  const messages = rest.messages.map(plainChatMessage);
  const chat: Thread = { ...rest, mode: "chat", messages };
  // Existing CLI sessions cache the old system prompt. Rebuild from the saved conversation if it was numbered.
  if (chat.agentSession && messages.some((m, i) => m !== rest.messages[i])) delete chat.agentSession;
  return chat;
}

function current(thread: Earlier): Thread {
  const { spec, orgId, reviewer, role, mode, ...rest } = thread;
  const now = restoreMode(rest, mode, spec);
  let last = spec?.length ? Math.max(0, ...itemIds(now.messages)) : 0;
  for (const item of spec?.filter((i) => !i.started) ?? []) {
    const text = callText({ name: "text", id: ++last, text: item.text });
    const files = item.files ?? [];
    now.messages.push({ id: item.id, role: "user", text, ...(files.length > 0 && { parts: [...files, { type: "text", text }] }), createdAt: item.createdAt });
  }
  if (orgId) now.teamId ??= orgId;
  // Before No project was a project: a chat in none is in it.
  now.projectId ??= NO_PROJECT;
  const part = reviewer ? "reviewer" : role;
  if (part) now.role = part === "subtask" ? "agent" : part;
  return isSpecTask(now) ? now : asAgentChat(now);
}

export const isThreadId = (id: string) => /^[0-9a-f-]{36}$/.test(id);
const missing = (err: unknown) => err instanceof Error && "code" in err && err.code === "ENOENT";
/** A file system call's error handler: `none` for a file or folder that isn't there; any other error thrown again. */
const orNone =
  <T>(none: T) =>
  (err: unknown): T => {
    if (missing(err)) return none;
    throw err;
  };

/** Plain JSON in `dir`: projects.json, sidebar.json, one file per thread in threads/. */
export class Store {
  /** Threads as last read or saved, by file name, read again only once the file's size or time changes. Never changed in place. */
  private kept = new Map<string, { thread: Thread; size: number; mtimeMs: number }>();
  /** Each thread's version, new each time it's read anew or saved: what the page has needn't be sent again. */
  private versions = new WeakMap<Thread, number>();
  private version = 0;
  /** Each thread file's writes, one after another, so what's kept is what's on disk. */
  private writes = new Map<string, Promise<unknown>>();
  /** Threads being made, by the IDs the page gave them (it shows each at once): until one's saved, what's asked of it waits. */
  private making = new Map<string, Promise<void>>();
  /** Told of each thread deleted (onDelete). */
  private deleted: ((thread: Thread) => void)[] = [];

  constructor(readonly dir: string) {}

  async projects(): Promise<StoredProject[]> {
    return (await readJson<StoredProject[]>(this.file("projects.json"))) ?? [];
  }

  saveProjects(projects: StoredProject[]): Promise<void> {
    return writeJson(this.file("projects.json"), projects);
  }

  /** Every thread, as kept: not to be changed in place. */
  async threads(): Promise<Thread[]> {
    const names = (await readdir(this.file("threads")).catch(orNone([]))).filter((name) => name.endsWith(".json"));
    const listed = new Set(names);
    for (const name of this.kept.keys()) if (!listed.has(name)) this.kept.delete(name);
    const threads = await Promise.all(
      names.map((name) =>
        this.read(name).catch((err: unknown) => {
          console.error(`skipping unreadable thread ${name}:`, err);
          return null;
        }),
      ),
    );
    return threads.filter((thread) => thread !== null);
  }

  /** The thread `id` is being made till `saved` settles: reading, changing or deleting it till then waits for it. */
  makes(id: string, saved: Promise<unknown>): void {
    const done: Promise<void> = saved
      .then(
        () => {},
        () => {},
      )
      .finally(() => {
        if (this.making.get(id) === done) this.making.delete(id);
      });
    this.making.set(id, done);
  }

  /** A thread, a copy of its own to change and save. */
  async thread(id: string): Promise<Thread | null> {
    const making = this.making.get(id);
    if (making) await making;
    const thread = isThreadId(id) ? await this.read(`${id}.json`) : null;
    return thread && structuredClone(thread);
  }

  /**
   * A thread as kept, only to read: not a copy, so not to be changed (`thread` gives one to change). A long chat's copy is a
   * deep one of every message, which paths asked often (each step of a reply, each tool call's approval, a preview's link)
   * needn't make.
   */
  async peek(id: string): Promise<Readonly<Thread> | null> {
    const making = this.making.get(id);
    if (making) await making;
    return isThreadId(id) ? this.read(`${id}.json`) : null;
  }

  /** As `thread`, there or an error saying it isn't. */
  async need(id: string): Promise<Thread> {
    const thread = await this.thread(id);
    if (!thread) throw new Error("Chat not found.");
    return thread;
  }

  /** Changes a saved thread, serialized with every other write of the app's files (replies too), so none is lost: what `change` returns. */
  update<T>(id: string, change: (thread: Thread) => T): Promise<T> {
    const making = this.making.get(id);
    // One being made, once it's saved: waited for outside the queue, which its making may need.
    if (making) return making.then(() => this.update(id, change));
    return serialized(async () => {
      const thread = await this.need(id);
      const result = change(thread);
      await this.saveThread(thread);
      return result;
    });
  }

  versionOf(thread: Thread): number {
    return this.versions.get(thread) ?? 0;
  }

  /** Older agent tabs had no role. Once repository layout is known, migrate them in memory just like current(). */
  restoreAgentModes(threads: Thread[], repositories: ReadonlySet<string>, branches: Layout["branches"]): Thread[] {
    const mains = new Set<string>();
    // The page lists open chats oldest first. Only the first in each repository worktree is its main chat.
    return threads.map((thread) => {
      const worktree = thread.worktreePath;
      if (!worktree || !thread.projectId || !repositories.has(thread.projectId) || thread.archivedAt || thread.role) return thread;
      if (!branches[worktree] && !mains.has(worktree)) {
        mains.add(worktree);
        return thread;
      }
      const chat = asAgentChat(thread);
      if (chat !== thread) {
        const name = `${thread.id}.json`;
        const kept = this.kept.get(name);
        if (kept?.thread === thread) this.keep(name, chat, kept.size, kept.mtimeMs);
      }
      return chat;
    });
  }

  /** Saves the thread, which is then kept as it is: not to be changed after. */
  saveThread(saved: Thread): Promise<void> {
    const thread = isSpecTask(saved) ? saved : asAgentChat(saved);
    const name = `${thread.id}.json`;
    return this.writing(name, async () => {
      const file = this.file("threads", name);
      await writeJson(file, thread);
      const { size, mtimeMs } = await stat(file);
      this.keep(name, thread, size, mtimeMs);
    });
  }

  /**
   * Deletes a thread: in turn with every other write of the app's files (`update`'s, a reply's last save too), so none that
   * read it before brings it back after. One being made, once it's saved, waited for outside the queue, as `update` does.
   */
  async deleteThread(id: string): Promise<void> {
    if (!isThreadId(id)) return;
    const making = this.making.get(id);
    if (making) await making;
    const gone = await this.thread(id).catch(() => null);
    const name = `${id}.json`;
    await serialized(() =>
      this.writing(name, async () => {
        await rm(this.file("threads", name), { force: true });
        this.kept.delete(name);
      }),
    );
    if (gone) for (const told of this.deleted) told(gone);
  }

  /** Told of each thread deleted, as it was: its checkpoints go with it (main.ts, checkpoints.ts). */
  onDelete(listener: (thread: Thread) => void): void {
    this.deleted.push(listener);
  }

  private keep(name: string, thread: Thread, size: number, mtimeMs: number): void {
    this.kept.set(name, { thread, size, mtimeMs });
    this.versions.set(thread, ++this.version);
  }

  /** The thread file as kept, unless it's changed since (or isn't kept yet): then as it's read now. */
  private async read(name: string): Promise<Thread | null> {
    const file = this.file("threads", name);
    const info = await stat(file).catch(orNone(null));
    if (!info) {
      this.kept.delete(name);
      return null;
    }
    const kept = this.kept.get(name);
    if (kept?.size === info.size && kept.mtimeMs === info.mtimeMs) return kept.thread;
    const saved = await readJson<Earlier>(file);
    if (!saved) return null;
    const thread = current(saved);
    this.keep(name, thread, info.size, info.mtimeMs);
    return thread;
  }

  private writing(name: string, write: () => Promise<void>): Promise<void> {
    const run = (this.writes.get(name) ?? Promise.resolve()).then(write, write);
    const settled = run.catch(() => {});
    this.writes.set(name, settled);
    void settled.then(() => {
      if (this.writes.get(name) === settled) this.writes.delete(name);
    });
    return run;
  }

  async layout(): Promise<Layout> {
    const saved = await readJson<Partial<Layout>>(this.file("sidebar.json"));
    // Only what's known: anything older versions saved is dropped.
    return { projects: saved?.projects ?? [], worktrees: saved?.worktrees ?? {}, agentTabs: saved?.agentTabs ?? {}, archivedWorktrees: saved?.archivedWorktrees ?? [], branches: saved?.branches ?? {}, pastBranches: saved?.pastBranches ?? {} };
  }

  saveLayout(layout: Layout): Promise<void> {
    return writeJson(this.file("sidebar.json"), layout);
  }

  /** Where new worktrees go: the folder chosen in Settings, else ~/.void/worktrees. */
  worktreesFolder = (): Promise<FolderSetting> => this.folder("worktrees.json", defaultWorktreesFolder());
  saveWorktreesFolder = (folder: string | null): Promise<FolderSetting> => this.saveFolder("worktrees.json", folder, defaultWorktreesFolder());
  /** How new worktrees are made: as chosen in Settings, else as this platform has them at first (on Windows, by git). */
  worktreeMode = async (): Promise<WorktreeMode> => {
    const saved = (await readJson<{ mode?: unknown }>(this.file("worktree-mode.json")).catch(() => null))?.mode;
    return saved === "git" || saved === "cow" ? saved : defaultWorktreeMode(process.platform);
  };
  /** Kept only if it isn't the platform's own, so the first one's what a platform has; one it doesn't know (sent as anything) is its own. */
  saveWorktreeMode = async (mode: WorktreeMode): Promise<WorktreeMode> => {
    const sent: unknown = mode;
    const other = (sent === "git" || sent === "cow") && sent !== defaultWorktreeMode(process.platform);
    await writeJson(this.file("worktree-mode.json"), other ? { mode } : {});
    return this.worktreeMode();
  };
  /** Where new projects go: the folder chosen in Settings, else the Desktop (with data of its own, as the checks have, in it). */
  projectsFolder = (): Promise<FolderSetting> => this.folder("projects-folder.json", this.defaultProjectsFolder());
  saveProjectsFolder = (folder: string | null): Promise<FolderSetting> => this.saveFolder("projects-folder.json", folder, this.defaultProjectsFolder());

  /** The folders Void makes worktrees in: the one chosen, and the default one (as it may have been before). */
  async ownWorktreeFolders(): Promise<string[]> {
    return [...new Set([(await this.worktreesFolder()).path, defaultWorktreesFolder()])];
  }

  private defaultProjectsFolder(): string {
    return process.env.VOID_DATA_DIR ? path.join(this.dir, "projects") : path.join(homedir(), "Desktop");
  }

  private async folder(name: string, fallback: string): Promise<FolderSetting> {
    const saved = await readJson<{ path?: unknown }>(this.file(name)).catch(() => null);
    const chosen = typeof saved?.path === "string" && path.isAbsolute(saved.path) ? saved.path : null;
    return { path: chosen ?? fallback, custom: chosen !== null };
  }

  /** Keeps the folder chosen; null, or the default folder itself, goes back to the default. */
  private async saveFolder(name: string, folder: string | null, fallback: string): Promise<FolderSetting> {
    await writeJson(this.file(name), folder !== null && path.resolve(folder) !== fallback ? { path: folder } : {});
    return this.folder(name, fallback);
  }

  private file(...parts: string[]): string {
    return path.join(this.dir, ...parts);
  }
}

const defaultWorktreesFolder = () => path.join(homedir(), ".void", "worktrees");

/** A JSON file the app wrote, as `T` (unchecked); null if there's none. */
export async function readJson<T>(file: string): Promise<T | null> {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the app's own files, as it wrote them
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (err) {
    return orNone(null)(err);
  }
}

/** Written to a temp file, then renamed into place, so a crash never leaves half a file. */
export async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}

/**
 * A JSON file of the app's (`empty` while there's none, or it can't be read), changed one change after another so none is lost:
 * `change` writes what `edit` makes of it, and gives that.
 */
export function jsonFile<T>(file: () => string, empty: () => T) {
  const lock = oneAtATime();
  const read = async () => (await readJson<T>(file()).catch(() => null)) ?? empty();
  return {
    read: () => lock(read),
    change: (edit: (value: T) => T | Promise<T>) =>
      lock(async () => {
        const value = await edit(await read());
        await writeJson(file(), value);
        return value;
      }),
  };
}
