import type { FileUIPart } from "ai";
import { useSyncExternalStore } from "react";
import { boardKey, type ComposerDraft } from "../shared/composerDrafts";
import type { AppState } from "../shared/types";
import { api } from "./api";
import { queryClient, stateKey } from "./queries";

// What's in each input box and not sent, its words and files (docs/design.md, Drafts), by its box (`key`): a chat's ID, or a
// board's place (draftKey). All read before the window first draws (main.tsx), so a box has its own from its first frame;
// changed as it's typed in, and kept by the main process (main/composerDrafts.ts), there after a restart as it was left.

export { boardKey } from "../shared/composerDrafts";

/** The team shown now. */
export const shownTeam = (): string | null => queryClient.getQueryData<AppState>(stateKey)?.cloud.currentTeam ?? null;

/**
 * A board's box's key: its place in the team shown, so what's attached in one team's board isn't in another's. Taken as it's
 * sent where what happens next waits (another team can be shown by then).
 */
export const draftKey = (place: { projectId: string | null; worktreePath: string | null }) => boardKey(place, shownTeam());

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

/**
 * The boards' words as earlier versions kept them, in the page's own storage, by project and worktree (`project \0 worktree`):
 * taken in with the rest as the team shown's, once they're kept.
 */
const EARLIER = "new-chat-drafts";

async function takeEarlier(team: string | null): Promise<void> {
  let earlier: unknown;
  try {
    earlier = JSON.parse(localStorage.getItem(EARLIER) ?? "null");
  } catch {
    earlier = null;
  }
  if (typeof earlier !== "object" || earlier === null) return localStorage.removeItem(EARLIER);
  const saving: Promise<void>[] = [];
  for (const [place, text] of Object.entries(earlier)) {
    const [projectId, worktreePath, ...more] = place.split("\0");
    if (typeof text !== "string" || worktreePath === undefined || more.length > 0) continue;
    const key = boardKey({ projectId: projectId || null, worktreePath: worktreePath || null }, team);
    const saved = !draftOf(key).text && change(key, { text });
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

/** Every box's, read before the window first draws (main.tsx); an earlier version's boards' words, as `team`'s (the team shown). */
export async function readDrafts(team: Promise<string | null>): Promise<void> {
  const saved: unknown = await api.composerDrafts();
  drafts = new Map(isDrafts(saved) ? Object.entries(saved) : []);
  await takeEarlier(await team);
}
