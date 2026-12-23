import { app } from "electron";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { boardWorktree, type ComposerDraft } from "../shared/composerDrafts";
import type { Attachment } from "../shared/types";
import type { Handlers } from "./ipc";
import { oneAtATime } from "./layout";
import { isThreadId, readJson, writeJson, type Store } from "./store";

// What's in each input box and not sent (docs/design.md, Drafts), by its box: a chat's ID, or a board's place (its team, project
// and worktree: shared/composerDrafts.ts boardKey). The page has them all before it draws (renderer/composerDrafts.ts); here
// they're kept as it changes them, a file each in composer-drafts/, written as typing pauses (every few seconds while it
// doesn't), and what's left as the app quits. A crash loses what changed since the last write.

/**
 * A draft's file: a data URL alone, as the page reads every file it's given into one; a large file's is a signed link
 * (LINKED_FILE's, main/attachmentLinks.ts), kept as it is, checked as it's read.
 */
const File = z.object({ type: z.literal("file"), mediaType: z.string(), url: z.string().startsWith("data:"), filename: z.string().optional(), from: z.string().optional() });
const Change = z.object({ text: z.string().optional(), files: z.array(z.unknown()).optional() });
const Saved = z.object({ key: z.string(), text: z.string(), files: z.array(File) });

const attachment = ({ mediaType, url, filename, from }: z.infer<typeof File>): Attachment => ({ type: "file", mediaType, url, ...(filename !== undefined && { filename }), ...(from && { from }) });
/** The page's files that can be kept (data URLs): one that can't (a message's from long ago, say) isn't, the rest are. */
const keepable = (files: unknown[]) => files.flatMap((file) => {
  const read = File.safeParse(file);
  return read.success ? [attachment(read.data)] : [];
});

/** A chat's ID, or a board's place, in its team (shared/composerDrafts.ts boardKey). */
const isKey = (key: string) => isThreadId(key) || (key.length < 8192 && boardWorktree(key) !== null);
/** Its file's name: a chat's ID, or a board's place's hash (a path isn't a name). */
const nameOf = (key: string) => (isThreadId(key) ? key : `board-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`);

/**
 * Still wanted: a chat's, while it's there; a board's, always. Its worktree's folder isn't looked at: one on a drive that's
 * stuck would hold up the app's start, and one not mounted yet would lose its draft for good. A draft's small.
 */
const wanted = (target: Store, key: string): Promise<boolean> => (isThreadId(key) ? target.has(key) : Promise.resolve(true));

/**
 * Every draft saved; those of chats that are gone, deleted, as is any file that isn't one (half written, say: one being written
 * now, by another app open on the same data folder, isn't).
 */
async function readAll(target: Store, folder: string): Promise<Map<string, ComposerDraft>> {
  const drafts = new Map<string, ComposerDraft>();
  const names = await readdir(folder).catch(() => []);
  await Promise.all(names.map(async (name) => {
    const file = path.join(folder, name);
    if (name.endsWith(".tmp")) {
      const at = await stat(file).then((s) => s.mtimeMs, () => 0);
      if (Date.now() - at > 60_000) await rm(file, { force: true });
      return;
    }
    const saved = Saved.safeParse(await readJson<unknown>(file).catch(() => null));
    // A board's from before drafts were a team's (its project and worktree alone): left as it is, as whose it was isn't known.
    if (saved.success && saved.data.key.split("\0").length === 2) return;
    const key = saved.success && `${nameOf(saved.data.key)}.json` === name && isKey(saved.data.key) ? saved.data.key : null;
    if (saved.success && key && (await wanted(target, key))) drafts.set(key, { text: saved.data.text, files: saved.data.files.map(attachment) });
    else await rm(file, { force: true });
  }));
  return drafts;
}

export function composerDraftHandlers(target: Store) {
  const folder = path.join(target.dir, "composer-drafts");
  const fileOf = (key: string) => path.join(folder, `${nameOf(key)}.json`);
  const kept = new Map<string, ComposerDraft>();
  const loaded = readAll(target, folder).then((drafts) => {
    for (const [key, draft] of drafts) kept.set(key, draft);
  }, (err: unknown) => console.error("Couldn't read the input boxes' drafts:", err));
  // Each draft's changes, counted (`changes`), and how far its file has them (`written`); those waiting to be written.
  let count = 0;
  const changes = new Map<string, number>();
  const written = new Map<string, number>();
  const queued = new Set<string>();
  const write = oneAtATime();
  let timer: NodeJS.Timeout | undefined;
  let since = 0;

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const [key, at] of changes) {
      if (written.get(key) === at || queued.has(key)) continue;
      queued.add(key);
      void write(async () => {
        // As it is now, whatever's changed since it was queued.
        queued.delete(key);
        const now = changes.get(key);
        const draft = kept.get(key);
        await (draft ? writeJson(fileOf(key), { key, ...draft }) : rm(fileOf(key), { force: true }));
        if (now !== undefined) written.set(key, now);
      }).catch((err: unknown) => console.error("Couldn't save a draft:", err));
    }
  };
  /** Written once typing pauses (half a second), or every five seconds while it doesn't. */
  const changed = (key: string) => {
    changes.set(key, ++count);
    if (!timer) since = Date.now();
    clearTimeout(timer);
    timer = setTimeout(flush, Date.now() - since > 5000 ? 0 : 500);
  };
  // A chat deleted: its draft too.
  target.onDelete((thread) => {
    if (kept.delete(thread.id)) changed(thread.id);
  });
  // Quitting (an update's restart too: its windows close first, their last changes sent as they do), what's not written yet,
  // at once: nothing's left to wait on.
  app.on("will-quit", () => {
    clearTimeout(timer);
    for (const [key, at] of changes) {
      if (written.get(key) === at) continue;
      try {
        const draft = kept.get(key);
        if (!draft) {
          rmSync(fileOf(key), { force: true });
          continue;
        }
        mkdirSync(folder, { recursive: true });
        const tmp = `${fileOf(key)}.${randomUUID()}.tmp`;
        writeFileSync(tmp, JSON.stringify({ key, ...draft }));
        renameSync(tmp, fileOf(key));
      } catch (err) {
        console.error("Couldn't save a draft on quit:", err);
      }
    }
  });

  return {
    composerDrafts: async () => {
      await loaded;
      return Object.fromEntries(kept);
    },
    saveComposerDraft: async (key, change) => {
      const given = Change.safeParse(change);
      if (typeof key !== "string" || !isKey(key) || !given.success) throw new Error("Couldn’t keep that draft.");
      await loaded;
      const was = kept.get(key);
      const { text = was?.text ?? "", files } = given.data;
      const draft = { text, files: files ? keepable(files) : (was?.files ?? []) };
      if (draft.text || draft.files.length > 0) kept.set(key, draft);
      else if (!kept.delete(key)) return;
      changed(key);
    },
  } satisfies Partial<Handlers>;
}
