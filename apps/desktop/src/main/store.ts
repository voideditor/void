import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { FileUIPart } from "ai";
import { userMessage } from "../shared/newChat";
import { listed } from "../shared/threadInfo";
import { NO_PROJECT, type ChatMessages, type FolderSetting, type Fork, type Holding, type Thread, type ThreadInfo, type Trigger } from "../shared/types";
import { labelsFrom, type Label } from "../shared/labels";
import { defaultWorktreeMode, type WorktreeMode } from "../shared/worktreeMode";
import { light } from "./chatImages";
import { doing } from "./doing";
import { migrateMessages } from "./migrateMessages";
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
  /**
   * Worktrees the app made off another (a tab's branch, an agent's: agent/agentTools.ts branchOf): each one's path -> the path
   * of the one it was made off, what its work's compared with (Worktree.from). Never which session a chat's in: that's its
   * link (shared/sessions.ts).
   */
  branches: Record<string, string>;
  /** Worktree path -> the branches it was on before its own, oldest first (Worktree.past). */
  pastBranches: Record<string, string[]>;
  /** Worktree path -> where its work starts (Worktree.fork). */
  forks: Record<string, Fork>;
  /** Each tab seen on its own since (taskLife.ts seenByTab): its agents' chats seen as far as their sessions were then. */
  seenByTab?: true;
  /** Each chat linked to its session since (linkTabs.ts), its session's chats no longer found by where they work. */
  linkedTabs?: true;
}

/** A thread file as older versions wrote it. */
type Earlier = Omit<Thread, "role" | "triggers"> & {
  /** Versioned files store the user's literal text, including any leading brackets. */
  format?: number;
  mode?: string;
  /** Subtasks were taken out: one's an agent of its task's now. Agents had a role of their own till Dec 24 (Role). */
  role?: Thread["role"] | "subtask" | "agent";
  /** A tab's session's own chat (Dec 22-24), before each chat had one link: whom it reports to, if it names no other. */
  taskId?: string;
  /** Older versions saved pending requests separately. */
  spec?: { id: string; text: string; files?: FileUIPart[]; createdAt: number; started?: boolean }[];
  /** Teams were orgs. */
  orgId?: string;
  /** Before chats had roles. */
  reviewer?: boolean;
  /** A session ran on pull requests too, from Dec 26 to 31. */
  triggers?: (Trigger | { kind: "pull_request" })[];
};

/** Its part (Role), as older versions said it: a reviewer flagged, a subtask or an agent none now (shared/sessions.ts), whom it reports to (`taskId`, a tab's session's own chat) unless it names another. */
function parted(now: Thread, { reviewer, role, taskId }: { reviewer: Earlier["reviewer"]; role: Earlier["role"]; taskId: Earlier["taskId"] }): void {
  const part = reviewer ? "reviewer" : role;
  if (part === "agent" || part === "subtask" || !part) {
    if (taskId !== undefined) now.parentId ??= taskId;
  } else now.role = part;
}

function current(thread: Earlier): Thread {
  const { format, spec, orgId, reviewer, role, mode, taskId, triggers, ...rest } = thread;
  const now: Thread = rest;
  // Only PR bots run on pull requests: a session's schedules are kept, any pull request trigger of before dropped (Mathew's call, Jan 1:
  // "just remove it dont worry about it breaking for some people").
  const schedules = triggers?.filter((t): t is Trigger => t.kind === "schedule");
  if (schedules?.length) now.triggers = schedules;
  if (!format && mode !== "chat") migrateMessages(now, mode === "spec" || !!spec?.length);
  for (const item of spec ?? []) {
    if (!item.started) now.messages.push(userMessage({ id: item.id, typed: item.text, files: item.files ?? [], createdAt: item.createdAt }));
  }
  if (orgId) now.teamId ??= orgId;
  // Before No project was a project: a chat in none is in it.
  now.projectId ??= NO_PROJECT;
  parted(now, { reviewer, role, taskId });
  return now;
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

/** Runs tasks `n` at a time, the rest waiting their turn in order. */
function atMost(n: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= n) await new Promise<void>((go) => waiting.push(go));
    running++;
    try {
      return await task();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

/** How many chats read whole are kept, those last used, besides those a page holds (`holding`); and how much of them, at most. */
const WHOLE_KEPT = 8;
const WHOLE_BYTES = 64e6;
/** A chat's file past this, in bytes, is long to read: the page never waits on it (ThreadInfo.long). */
const LONG = 2e6;
/** A chat as it's listed, its file `size` long. */
const listedAt = (thread: Thread, size: number): ThreadInfo => ({ ...listed(thread), ...(size > LONG && { long: true as const }) });
/** Thread files read (parsed whole, for their info) at once: a folder of them never all in memory together. */
const READ_AT_ONCE = 4;

/** A chat's file as last read or saved: its info, its size and time (read again only once they change), and its version. */
type Kept = { info: ThreadInfo; size: number; mtimeMs: number; version: number };

/** Plain JSON in `dir`: projects.json, sidebar.json, one file per thread in threads/. */
export class Store {
  /**
   * Every thread file's chat as listed (ThreadInfo: no messages), by file name: read again only once its size or time
   * changes. Never changed in place. All the app keeps of every chat: never their messages, which are the user's whole history.
   */
  private kept = new Map<string, Kept>();
  /**
   * Chats read or saved whole, by file name, the last used last: the few last used (WHOLE_KEPT) and those a page holds open,
   * each as of its file's version (`kept`'s). Never changed in place.
   */
  private wholes = new Map<string, { thread: Thread; version: number }>();
  /** The chats the page holds open (main/ipc.ts), by file name: kept whole while it does. */
  private holding = new Set<string>();
  /** Each info's version, new each time its file's read anew or saved: what the page has needn't be sent again. */
  private versions = new WeakMap<ThreadInfo, number>();
  private version = 0;
  /** Thread files being parsed, a few at a time (READ_AT_ONCE). */
  private parsing = atMost(READ_AT_ONCE);
  /** Each thread file's writes, one after another, so what's kept is what's on disk. */
  private writes = new Map<string, Promise<unknown>>();
  /** Threads being made, by the IDs the page gave them (it shows each at once): until one's saved, what's asked of it waits. */
  private making = new Map<string, Promise<void>>();
  /** Told of each thread deleted (onDelete). */
  private deleted: ((thread: Thread) => void)[] = [];

  constructor(readonly dir: string) {}

  async projects(): Promise<StoredProject[]> {
    // What earlier versions saved and no screen has any more: a branch saved to merge into went on deciding where work started.
    const saved = await readJson<(StoredProject & { gitPermissions?: unknown; mergeInto?: unknown })[]>(this.file("projects.json"));
    return saved?.map(({ gitPermissions, mergeInto, ...project }) => project) ?? [];
  }

  saveProjects(projects: StoredProject[]): Promise<void> {
    return writeJson(this.file("projects.json"), projects);
  }

  /** The labels sessions can be put under (Label), in the order made; none saved yet, the defaults (labelsFrom). */
  async labels(): Promise<Label[]> {
    return labelsFrom(await readJson<unknown>(this.file("labels.json")));
  }

  saveLabels(labels: Label[]): Promise<void> {
    return writeJson(this.file("labels.json"), labels);
  }

  /** Every thread, as listed (without its messages: `thread` or `whole` reads them), as kept: not to be changed in place. */
  async threads(): Promise<ThreadInfo[]> {
    const names = (await readdir(this.file("threads")).catch(orNone([]))).filter((name) => name.endsWith(".json"));
    const listed = new Set(names);
    for (const name of this.kept.keys()) if (!listed.has(name)) this.forget(name);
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

  /** A thread as listed (without its messages), as kept: not to be changed in place. */
  async info(id: string): Promise<ThreadInfo | null> {
    const making = this.making.get(id);
    if (making) await making;
    return isThreadId(id) ? this.read(`${id}.json`) : null;
  }

  /** Whether a thread's saved, by its file alone, not read; one that can't be looked at is taken to be. */
  async has(id: string): Promise<boolean> {
    return isThreadId(id) && stat(this.file("threads", `${id}.json`)).then(() => true, (err: unknown) => !missing(err));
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

  /** A thread whole, its messages too, a copy of its own to change and save. */
  async thread(id: string): Promise<Thread | null> {
    const thread = await this.whole(id);
    return thread && structuredClone(thread);
  }

  /**
   * A thread whole, its messages too, as saved: not to be changed (`thread` gives a copy to change). Kept for the next read,
   * with the few last read; not `keep`, read only (one of many read in turn, as a search reads them).
   */
  async whole(id: string, { keep = true }: { keep?: boolean } = {}): Promise<Thread | null> {
    const making = this.making.get(id);
    if (making) await making;
    return isThreadId(id) ? this.readWhole(`${id}.json`, keep) : null;
  }

  /** As `thread`, there or an error saying it isn't. */
  async need(id: string): Promise<Thread> {
    const thread = await this.thread(id);
    if (!thread) throw new Error("Chat not found.");
    return thread;
  }

  /** Changes a saved thread, serialized with every other write of the app's files (replies too), so none is lost: what `change` returns. */
  update<T>(id: string, change: (thread: Thread) => T | Promise<T>): Promise<T> {
    const making = this.making.get(id);
    // One being made, once it's saved: waited for outside the queue, which its making may need.
    if (making) return making.then(() => this.update(id, change));
    return serialized(async () => {
      const thread = await this.need(id);
      const result = await change(thread);
      await this.saveThread(thread);
      return result;
    });
  }

  versionOf(thread: ThreadInfo): number {
    return this.versions.get(thread) ?? 0;
  }

  /** The chats a page holds open (their messages: renderer/chatMessages.ts), as its latest call says: kept whole while it does. */
  held(holding: Holding): void {
    this.holding = new Set(Object.keys(holding).filter(isThreadId).map((id) => `${id}.json`));
  }

  /** As `held`; and each read whole now, if it isn't kept whole as it is, to be sent (main/ipc.ts). */
  async hold(holding: Holding): Promise<void> {
    this.held(holding);
    await Promise.all([...this.holding].map((name) => this.readWhole(name, true).catch(() => null)));
    this.trim();
  }

  /** A chat's messages, read whole for a page that's to hold them (renderer/chatMessages.ts readChat); null for none. */
  async messagesOf(id: string): Promise<ChatMessages | null> {
    const thread = await this.whole(id);
    if (!thread) return null;
    return this.messagesNow(id) ?? { version: 0, messages: light(id, thread.messages), ...(thread.steers && { steers: thread.steers }) };
  }

  /**
   * A chat's messages at once, read from its file now if they aren't kept whole as it is: for a page to show it in the frame
   * it's asked for in, with whatever else changed then (renderer/chatMessages.ts readChatNow), when it wasn't read ahead.
   * Null for none, or one being made (the page has its own).
   */
  messagesAtOnce(id: string): ChatMessages | null {
    if (!isThreadId(id) || this.making.has(id)) return null;
    const name = `${id}.json`;
    const file = this.file("threads", name);
    try {
      const stats = statSync(file);
      const kept = this.kept.get(name);
      if (kept?.size !== stats.size || kept.mtimeMs !== stats.mtimeMs || this.wholes.get(name)?.version !== kept.version) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the app's own file, as it wrote it
        this.took(name, JSON.parse(readFileSync(file, "utf8")) as Earlier, { stats, was: kept }, true);
      }
    } catch {
      return null;
    }
    return this.messagesNow(id);
  }

  /** A chat's messages as kept whole now, at its version now, their pictures by address (chatImages.ts); null if it isn't (`hold` reads it). */
  messagesNow(id: string): ChatMessages | null {
    const name = `${id}.json`;
    const whole = this.wholes.get(name);
    const kept = this.kept.get(name);
    if (!whole || !kept || whole.version !== kept.version) return null;
    return { version: whole.version, messages: light(id, whole.thread.messages), ...(whole.thread.steers && { steers: whole.thread.steers }) };
  }

  /** Saves the thread, which is then kept as it is: not to be changed after. */
  saveThread(thread: Thread): Promise<void> {
    const name = `${thread.id}.json`;
    return this.writing(name, async () => {
      const file = this.file("threads", name);
      await writeJson(file, { ...thread, format: 1 });
      const stats = await stat(file);
      const version = this.keep(name, listedAt(thread, stats.size), stats);
      this.keepWhole(name, thread, version);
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
        this.forget(name);
      }),
    );
    if (gone) for (const told of this.deleted) told(gone);
  }

  /** Told of each thread deleted, as it was: its checkpoints go with it (main.ts, checkpoints.ts). */
  onDelete(listener: (thread: Thread) => void): void {
    this.deleted.push(listener);
  }

  /** Keeps a chat's info, as of its file now (its size and time), at a new version: that version. */
  private keep(name: string, info: ThreadInfo, { size, mtimeMs }: { size: number; mtimeMs: number }): number {
    const version = ++this.version;
    this.kept.set(name, { info, size, mtimeMs, version });
    this.versions.set(info, version);
    return version;
  }

  private forget(name: string): void {
    this.kept.delete(name);
    this.wholes.delete(name);
  }

  /** A chat read or saved whole, kept as the last used (with the few before it, and those held: `trim`). */
  private keepWhole(name: string, thread: Thread, version: number): void {
    this.wholes.delete(name);
    this.wholes.set(name, { thread, version });
    this.trim();
  }

  /** The chats kept whole, but those held: the last used, WHOLE_KEPT of them at most, and WHOLE_BYTES of files; always the last. */
  private trim(): void {
    let count = 0;
    let bytes = 0;
    for (const name of [...this.wholes.keys()].reverse()) {
      if (this.holding.has(name)) continue;
      count++;
      bytes += this.kept.get(name)?.size ?? 0;
      if (count > 1 && (count > WHOLE_KEPT || bytes > WHOLE_BYTES)) this.wholes.delete(name);
    }
  }

  /** The thread file's info as kept, unless it's changed since (or isn't kept yet): then as it's read now. */
  private async read(name: string): Promise<ThreadInfo | null> {
    const stats = await stat(this.file("threads", name)).catch(orNone(null));
    if (!stats) {
      this.forget(name);
      return null;
    }
    const kept = this.kept.get(name);
    if (kept?.size === stats.size && kept.mtimeMs === stats.mtimeMs) return kept.info;
    // Parsed whole, a few files at once: its info kept, its messages not (but for one kept whole already, as it's read again).
    return this.parsing(async () => (await this.readFile(name, stats))?.info ?? null);
  }

  /**
   * The thread file read whole now (as it was at `stats`), and its info kept (`kept`): whole too, if it was (or `keep`). One
   * saved meanwhile is as it was saved: what this read may be older.
   */
  private async readFile(name: string, stats: { size: number; mtimeMs: number }, keep = false): Promise<{ thread: Thread; info: ThreadInfo } | null> {
    const was = this.kept.get(name);
    const saved = await readJson<Earlier>(this.file("threads", name));
    return saved && this.took(name, saved, { stats, was }, keep);
  }

  /** A thread file as read (as it was at `stats`; `was`, what was kept as it was read), kept as `readFile` says. */
  private took(name: string, saved: Earlier, { stats, was }: { stats: { size: number; mtimeMs: number }; was: Kept | undefined }, keep: boolean): { thread: Thread; info: ThreadInfo } {
    const thread = current(saved);
    const now = this.kept.get(name);
    if (now && now !== was) {
      const whole = this.wholes.get(name);
      return { info: now.info, thread: whole?.version === now.version ? whole.thread : thread };
    }
    const info = listedAt(thread, stats.size);
    const version = this.keep(name, info, stats);
    if (keep || this.wholes.has(name)) this.keepWhole(name, thread, version);
    else this.wholes.delete(name);
    return { thread, info };
  }

  /** The thread file whole: as kept, unless it's changed since (or isn't kept whole): then as it's read now, kept whole if `keep`. */
  private async readWhole(name: string, keep: boolean): Promise<Thread | null> {
    const stats = await stat(this.file("threads", name)).catch(orNone(null));
    if (!stats) {
      this.forget(name);
      return null;
    }
    const kept = this.kept.get(name);
    const whole = this.wholes.get(name);
    if (kept?.size === stats.size && kept.mtimeMs === stats.mtimeMs && whole?.version === kept.version) {
      if (keep) this.keepWhole(name, whole.thread, whole.version);
      return whole.thread;
    }
    return (await this.readFile(name, stats, keep))?.thread ?? null;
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
    const saved = (await readJson<Partial<Layout>>(this.file("sidebar.json"))) ?? {};
    const { projects = [], worktrees = {}, agentTabs = {}, archivedWorktrees = [], branches = {}, pastBranches = {}, forks = {}, seenByTab, linkedTabs } = saved;
    // Only what's known: anything older versions saved is dropped.
    return { projects, worktrees, agentTabs, archivedWorktrees, branches, pastBranches, forks, ...(seenByTab && { seenByTab }), ...(linkedTabs && { linkedTabs }) };
  }

  saveLayout(layout: Layout): Promise<void> {
    return writeJson(this.file("sidebar.json"), layout);
  }

  /** Whether a chat's folder is archived (moved into .archived, or marked so): its chats wait for it to come back. */
  async worktreeArchived(folder: string | null): Promise<boolean> {
    return !!folder && (await this.layout()).archivedWorktrees.includes(folder);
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

/** A big file read or written, noted by its kind (a chat, or its own name) and size: a freeze then is likely its (doing.ts). */
function noted(did: "read" | "wrote", file: string, text: string): string {
  if (text.length > 1e6) doing(`${did} ${path.basename(path.dirname(file)) === "threads" ? "a chat" : path.basename(file)}, ${(text.length / 1e6).toFixed(1)} MB`);
  return text;
}

/** A JSON file the app wrote, as `T` (unchecked); null if there's none. */
export async function readJson<T>(file: string): Promise<T | null> {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the app's own files, as it wrote them
    return JSON.parse(noted("read", file, await readFile(file, "utf8"))) as T;
  } catch (err) {
    return orNone(null)(err);
  }
}

/** Written to a temp file, then renamed into place, so a crash never leaves half a file. */
export async function writeJson(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, noted("wrote", file, JSON.stringify(data, null, 2)));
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
