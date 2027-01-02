import type { Found } from "../../shared/find";
import { domFinder } from "./dom";

/**
 * Where a find's match picked is: the first in sight (it's just opened, or what it finds in is another: a file switched to);
 * the first from the one picked till now (what's typed changed); or the one it was on (`number`: its tab shown again).
 */
export type From = "view" | "here" | number;

/**
 * What finds in one kind of thing: the words of what's shown, a file's text, a terminal's, a browser tab's page. One whose
 * lights stay with what it finds in while it's out of sight (a terminal's, a page's) keeps them as its tab's left (`stop`'s
 * `keep`), and finds nothing again as it's shown again (`search` from a number): its find, as it was left, is there still.
 */
export interface Finder {
  /** Finds `query` (none: its lights out), every match lit, one picked (`from`), scrolled to if it's out of sight (`scroll`). */
  search: (query: string, from: From, scroll: boolean) => void;
  /** On to the next match, or back, round the ends; scrolled to. */
  step: (forward: boolean) => void;
  /** What it's in changed (a reply coming in): found again, the match picked staying picked, nothing scrolled. */
  refresh: () => void;
  /** Done with: its lights out, but where they stay with what it found in (`keep`: its tab's left, its find open still). */
  stop: (keep: boolean) => void;
}

/** Made for a place: telling what it finds (`found`), in sight under `clear` (its find bar's bottom). */
export type MakeFinder = (found: (found: Found) => void, clear: () => number) => Finder;

/** What finds in an element in place of its words (a file's editor, a terminal), by the element. */
const own = new WeakMap<Element, MakeFinder>();

/** `el` finds by itself (`make`): a place it's shown in finds in it, not in its words (docs/design.md, Find). */
export function provideFinder(el: HTMLElement, make: MakeFinder): () => void {
  own.set(el, make);
  el.dataset.finds = "";
  return () => {
    own.delete(el);
    delete el.dataset.finds;
  };
}

/** What finds by itself in `root`, shown (a kept file's editor out of the page isn't). */
function ownFinder(root: Element): { el: Element; make: MakeFinder } | null {
  for (const el of root.querySelectorAll("[data-finds]")) {
    const make = own.get(el);
    if (make && el.checkVisibility()) return { el, make };
  }
  return null;
}

/**
 * How long what's shown rests before it's found in again; and, while it doesn't (a reply streaming in changes it every
 * frame), how long at most till it is all the same.
 */
const SETTLE = 150;
const SETTLE_MOST = 1000;

/**
 * Finds in a place (`root`, its anchor `anchor` in it): in what finds by itself there (provideFinder), else in its words; as
 * what's shown changes, in what it is then (another file, the words of another tab's part), found again.
 */
export function placeFinder(root: Element, anchor: Element, found: (found: Found) => void): Finder {
  let query = "";
  let target: Element | null = null;
  let inner: Finder | null = null;
  // In sight from under its bar (the anchor's), 8 clear of it.
  const clear = () => (anchor.firstElementChild ?? anchor).getBoundingClientRect().bottom + 8;
  /** Whether what it finds in is another now: the one before stopped, a new one made. */
  const retarget = (): boolean => {
    const next = ownFinder(root);
    if (inner && (next?.el ?? null) === target) return false;
    inner?.stop(false);
    target = next?.el ?? null;
    inner = next ? next.make(found, clear) : domFinder(root, found, clear);
    return true;
  };
  const refresh = () => {
    if (!query) return;
    if (retarget()) inner?.search(query, "view", false);
    else inner?.refresh();
  };
  let timer = 0;
  /** When what's shown first changed since it was last found in (0: it hasn't). */
  let since = 0;
  const watch = new MutationObserver((records) => {
    // Its own bar's count, changed, changes nothing found.
    if (records.every((r) => anchor.contains(r.target))) return;
    window.clearTimeout(timer);
    since ||= performance.now();
    const wait = performance.now() - since >= SETTLE_MOST ? 0 : SETTLE;
    timer = window.setTimeout(() => {
      since = 0;
      refresh();
    }, wait);
  });
  watch.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  return {
    search: (next, from, scroll) => {
      query = next;
      retarget();
      inner?.search(next, from, scroll);
    },
    step: (forward) => inner?.step(forward),
    refresh,
    stop: (keep) => {
      watch.disconnect();
      window.clearTimeout(timer);
      inner?.stop(keep);
    },
  };
}
