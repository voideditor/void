import { useSyncExternalStore } from "react";
import type { FindCommand, Found } from "../../shared/find";

// A find (docs/design.md, Find): ⌘F in the main area or the column beside it, each tab's its own, kept as it was left.

/** What a find bar shows, by its tab's key: open or not, what's typed, and the match picked of how many. */
export interface FindState extends Found {
  open: boolean;
  query: string;
  /** Counted up by each ⌘F: its field takes the focus, what's typed in it picked. */
  asked: number;
}

const CLOSED: FindState = { open: false, query: "", index: 0, count: 0, more: false, asked: 0 };
const states = new Map<string, FindState>();
const heard = new Set<() => void>();

export const findState = (key: string): FindState => states.get(key) ?? CLOSED;

const same = (a: FindState, b: FindState) => a.open === b.open && a.query === b.query && a.index === b.index && a.count === b.count && a.more === b.more && a.asked === b.asked;

export function setFind(key: string, change: Partial<FindState>): void {
  const was = findState(key);
  const now = { ...was, ...change };
  if (same(was, now)) return;
  states.set(key, now);
  for (const hear of heard) hear();
}

const subscribe = (hear: () => void) => {
  heard.add(hear);
  return () => void heard.delete(hear);
};

export const useFindState = (key: string): FindState => useSyncExternalStore(subscribe, () => findState(key));

/** What ⌘F and ⌘G do to a place's find: its anchor's (FindPlace), by its element. */
export interface FindPlaceActions {
  open: () => void;
  step: (forward: boolean) => void;
}

const places = new WeakMap<Element, FindPlaceActions>();

export function placeFind(anchor: Element, actions: FindPlaceActions): () => void {
  places.set(anchor, actions);
  return () => void places.delete(anchor);
}

/** A half of the column beside a chat (split, each its own), or a bot's Transcript: the side's places. */
const SIDE = '.side-half, [data-pane="side"]';

/** Where the user last clicked or moved the focus: in a place of the column beside the chat, or not (null). */
let lastSide: Element | null = null;
let wasSide = false;

/** Notes where each click and focus goes, for ⌘F to find there. Once, as the window starts. */
export function installFind(): void {
  // A find's own bar is in its place too: ⌘F typing in it is that find's.
  const note = ({ target }: Event) => {
    if (!(target instanceof Element)) return;
    lastSide = target.closest(SIDE);
    wasSide = lastSide !== null;
  };
  window.addEventListener("pointerdown", note, true);
  window.addEventListener("focusin", note, true);
}

const anchorIn = (area: Element | null | undefined) => area?.querySelector(".find-place") ?? null;

/**
 * The place the user's in: a browser tab's page having the focus (`inBrowser`), that tab's; where they last clicked or moved
 * the focus in the column beside the chat, its half's (gone since, its top's); anywhere else, the main area's.
 */
function placeAt(inBrowser: boolean): Element | null {
  // Only the front dialog (the last portal) can answer. Settings pages have a find; other dialogs block it.
  // Don't rely on aria-hidden: Radix leaves ancestors of live regions, like Find's count, exposed behind another page.
  const dialogs = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
  if (dialogs.length) return anchorIn(dialogs[dialogs.length - 1]);
  if (inBrowser) return anchorIn(document.querySelector(".browser-viewport[data-page]")?.closest(SIDE));
  if (lastSide?.isConnected) return anchorIn(lastSide);
  return (wasSide && anchorIn(document.querySelector(SIDE))) || document.querySelector('.find-place[data-region="main"]');
}

/** ⌘F: the find where the user is, open, its field ready to type in; ⌘G and ⇧⌘G: on to its next match, or back. */
export function findCommand(command: FindCommand, inBrowser: boolean): void {
  const anchor = placeAt(inBrowser);
  const place = anchor && places.get(anchor);
  if (!place) return;
  if (command === "find") place.open();
  else place.step(command === "find-next");
}
