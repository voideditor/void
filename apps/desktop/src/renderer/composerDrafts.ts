import type { FileUIPart } from "ai";
import { useSyncExternalStore } from "react";
import { boardKey, type ComposerDraft } from "../shared/composerDrafts";
import type { CloudState } from "../shared/teams";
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
 * taken in with the rest as the team shown's, once they're kept; only with one team at most. With more, they're dropped: which
 * team's board each was typed in isn't known, and another's words in this one's box would go with its next task.
 */
const EARLIER = "new-chat-drafts";

/** The teams there are and the one shown, as the app's state first has them. */
export type DraftTeams = Pick<CloudState, "teams" | "currentTeam"> | null;

/** What an earlier version kept (EARLIER), as it reads: none, nothing or something that doesn't read, null. */
function earlierDrafts(): object | null {
  try {
    const earlier: unknown = JSON.parse(localStorage.getItem(EARLIER) ?? "null");
    return typeof earlier === "object" ? earlier : null;
  } catch {
    return null;
  }
}

/** An earlier version's board's place (`project \0 worktree`), as its key in `team`; null, one that isn't a place. */
function earlierKey(place: string, team: string | null): string | null {
  const [projectId, worktreePath, ...more] = place.split("\0");
  return worktreePath === undefined || more.length > 0 ? null : boardKey({ projectId: projectId || null, worktreePath: worktreePath || null }, team);
}

async function takeEarlier(cloud: DraftTeams): Promise<void> {
  const earlier = earlierDrafts();
  if (!earlier || (cloud?.teams.length ?? 0) > 1) return localStorage.removeItem(EARLIER);
  const team = cloud?.currentTeam ?? null;
  const saving: Promise<void>[] = [];
  for (const [place, text] of Object.entries(earlier)) {
    const key = earlierKey(place, team);
    const saved = typeof text === "string" && key !== null && !draftOf(key).text && change(key, { text });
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

/** Every box's, read before the window first draws (main.tsx); an earlier version's boards' words, as the team shown's. */
export async function readDrafts(cloud: Promise<DraftTeams>): Promise<void> {
  const saved: unknown = await api.composerDrafts();
  drafts = new Map(isDrafts(saved) ? Object.entries(saved) : []);
  await takeEarlier(await cloud);
}
