import type { FileUIPart } from "ai";
import { useSyncExternalStore } from "react";
import { boardWorktree, type ComposerDraft } from "../shared/composerDrafts";
import { api } from "./api";

export { draftKey } from "../shared/composerDrafts";

// What's in each input box and not sent, its words and files (docs/design.md, Drafts), by its box (`key`): a chat's ID, or a
// board's place (draftKey). All read before the window first draws (main.tsx), so a box has its own from its first frame;
// changed as it's typed in, and kept by the main process (main/composerDrafts.ts), there after a restart as it was left.

const NONE: ComposerDraft = { text: "", files: [] };
let drafts = new Map<string, ComposerDraft>();
const told = new Set<() => void>();

export const draftOf = (key: string): ComposerDraft => drafts.get(key) ?? NONE;

export const isBlank = ({ text, files }: ComposerDraft) => !text && files.length === 0;

const sameFiles = (a: FileUIPart[], b: FileUIPart[]) => a.length === b.length && a.every((file, i) => file === b[i]);

/** A box's draft changed: what's given of it, the rest as it was. Only what changed goes to be kept (its files not again with each letter typed). */
function change(key: string, given: Partial<ComposerDraft>): Promise<void> | null {
  const was = draftOf(key);
  const changed: Partial<ComposerDraft> = {};
  if (given.text !== undefined && given.text !== was.text) changed.text = given.text;
  if (given.files && !sameFiles(given.files, was.files)) changed.files = given.files;
  if (changed.text === undefined && !changed.files) return null;
  const now = { ...was, ...changed };
  if (isBlank(now)) drafts.delete(key);
  else drafts.set(key, now);
  for (const tell of told) tell();
  return api.saveComposerDraft(key, changed);
}

export function setDraft(key: string, given: Partial<ComposerDraft>): void {
  void change(key, given)?.catch((err: unknown) => console.error("Couldn't keep a draft:", err));
}

/** What's in one box, taken to another in place of what's there: its words and its files, each if it has any. */
export function moveDraft(from: string, to: string): void {
  const { text, files } = draftOf(from);
  if (from === to || isBlank({ text, files })) return;
  setDraft(to, { ...(text && { text }), ...(files.length > 0 && { files }) });
  setDraft(from, NONE);
}

const watch = (tell: () => void) => {
  told.add(tell);
  return () => void told.delete(tell);
};

/** A box's draft, drawn again as it changes. */
export const useDraftOf = (key: string): ComposerDraft => useSyncExternalStore(watch, () => draftOf(key));

/** The boards' words as earlier versions kept them, in the page's own storage: taken in with the rest, once they're kept. */
const EARLIER = "new-chat-drafts";

async function takeEarlier(): Promise<void> {
  let earlier: unknown;
  try {
    earlier = JSON.parse(localStorage.getItem(EARLIER) ?? "null");
  } catch {
    earlier = null;
  }
  if (typeof earlier !== "object" || earlier === null) return localStorage.removeItem(EARLIER);
  const saving: Promise<void>[] = [];
  for (const [key, text] of Object.entries(earlier)) {
    const saved = typeof text === "string" && boardWorktree(key) !== null && !draftOf(key).text && change(key, { text });
    if (saved) saving.push(saved);
  }
  try {
    await Promise.all(saving);
    localStorage.removeItem(EARLIER);
  } catch (err) {
    // Taken in at the next start, then.
    console.error("Couldn't keep the boards' drafts:", err);
  }
}

/** Main's answer, as kept there: a page drawn with no main process (some checks') has none. */
const isDrafts = (value: unknown): value is Record<string, ComposerDraft> => typeof value === "object" && value !== null;

/** Every box's, read before the window first draws (main.tsx). */
export async function readDrafts(): Promise<void> {
  const saved: unknown = await api.composerDrafts();
  drafts = new Map(isDrafts(saved) ? Object.entries(saved) : []);
  await takeEarlier();
}
