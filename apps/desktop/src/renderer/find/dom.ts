import type { Found } from "../../shared/find";
import type { Finder, From } from "./finder";

/**
 * Not looked in: bars (tabs, titles), the find bar's place, input boxes, keys' words kept for screen readers, what finds by
 * itself (provideFinder: a file's editor, a terminal), and what has no words to show.
 */
const SKIP = ".bar, .find-place, .composer, .thread-composer, .new-chat, .key-text, [data-finds], svg, style, script, noscript, template, textarea, input, select, iframe";

/** At most this many matches, in a page's words or a file's (a chat of 500 messages has 10,000 "e"s). */
export const MOST = 10_000;

/** What's typed as a pattern: as typed, any run of space finding any run of space (a line's end too); its case's ignored. */
export const patternOf = (query: string): string => query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");

/** What's shown's words as one, where each text node starts in it: blocks a line apart, so no match runs from one into another. */
interface Words {
  text: string;
  nodes: Text[];
  starts: number[];
}

/**
 * An element as its words are found: gone (skipped, not drawn, see-through: so is all in it), its own words seen (not
 * hidden), the block they're in (itself, or the nearest round it that isn't a run of words: a link, bold, code); and whether
 * it's laid out only near the view (`lazy`, content-visibility: a long chat's messages, a long diff's pieces).
 */
interface Seen {
  gone: boolean;
  seen: boolean;
  block: Element;
  lazy: boolean;
}

/**
 * Runs of words, by their tags. In what's laid out only near the view, what's a run of words is told by its tag, not its
 * style: a style read there lays it out, which, over a chat of 500 messages, took over a second.
 */
const INLINE = new Set(["A", "ABBR", "B", "BDI", "BDO", "CITE", "CODE", "DATA", "DEL", "DFN", "EM", "I", "INS", "KBD", "LABEL", "MARK", "Q", "S", "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR"]);

/** How `el` is seen by its own style (read), under its parent (`up`). */
function styled(el: Element, up: Seen | null): Seen {
  const { display, opacity, visibility, contentVisibility } = getComputedStyle(el);
  const gone = display === "none" || opacity === "0" || contentVisibility === "hidden";
  // A filename is one word even though its two halves are flex items, to shorten it in the middle.
  const inline = display === "inline" || display === "contents" || up?.block.classList.contains("changed-file-name");
  return { gone, seen: !gone && visibility !== "hidden", block: up && inline ? up.block : el, lazy: contentVisibility === "auto" };
}

/** How `el` is seen (`known`: each element's, read once a search, its style once at most): from its parent's, and its own. */
function seenOf(el: Element, root: Element, skip: ReadonlySet<Element>, known: Map<Element, Seen>): Seen {
  const was = known.get(el);
  if (was) return was;
  const parent = el === root ? null : el.parentElement;
  const up = parent && seenOf(parent, root, skip, known);
  let is: Seen;
  if (up?.gone || skip.has(el) || (el instanceof HTMLElement && el.hidden)) is = { gone: true, seen: false, block: el, lazy: false };
  else if (up?.lazy) is = { gone: false, seen: up.seen, block: INLINE.has(el.tagName) ? up.block : el, lazy: true };
  else is = styled(el, up);
  known.set(el, is);
  return is;
}

/** The words shown in `root`, as one (its text nodes', native: no call per node), a line between blocks and at a line break. */
function wordsIn(root: Element): Words {
  const words: Words = { text: "", nodes: [], starts: [] };
  const skip = new Set(root.querySelectorAll(SKIP));
  const known = new Map<Element, Seen>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let last: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    const is = parent && node instanceof Text && node.data ? seenOf(parent, root, skip, known) : null;
    if (!is?.seen || !(node instanceof Text)) continue;
    if (last && (is.block !== last || node.previousSibling instanceof HTMLBRElement)) words.text += "\n";
    last = is.block;
    words.nodes.push(node);
    words.starts.push(words.text.length);
    words.text += node.data;
  }
  return words;
}

/** The text node `offset` (in `words.text`) is in, and where in it; in a line between blocks, the end of the one before (a match's end) or the next's start. */
function pointAt({ nodes, starts }: Words, offset: number, end: boolean): [Text, number] | null {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) lo = mid;
    else hi = mid - 1;
  }
  const node = nodes[lo];
  const start = starts[lo];
  if (!node || start === undefined) return null;
  if (end ? offset <= start + node.length : offset < start + node.length) return [node, offset - start];
  const next = nodes[lo + 1];
  return end || !next ? [node, node.length] : [next, 0];
}

function matchesIn(words: Words, query: string): Range[] {
  const ranges: Range[] = [];
  if (!query.trim()) return ranges;
  const pattern = new RegExp(patternOf(query), "gi");
  for (let match = pattern.exec(words.text); match && ranges.length < MOST; match = pattern.exec(words.text)) {
    const from = pointAt(words, match.index, false);
    const to = pointAt(words, pattern.lastIndex, true);
    if (!from || !to) continue;
    const range = new Range();
    range.setStart(...from);
    range.setEnd(...to);
    ranges.push(range);
  }
  return ranges;
}

/** Where a match is drawn; one not laid out (far up a long chat: content-visibility), the box round it. */
function rectOf(range: Range): DOMRect {
  const rect = range.getBoundingClientRect();
  if (rect.width || rect.height) return rect;
  for (let el = range.startContainer.parentElement; el; el = el.parentElement) {
    const box = el.getBoundingClientRect();
    if (box.width || box.height) return box;
  }
  return rect;
}

/** The first match drawn below `top` (what's in sight starts there); none, the first. Matches go down the page as they go on. */
function firstBelow(ranges: readonly Range[], top: number): number {
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid];
    if (range && rectOf(range).bottom > top) hi = mid;
    else lo = mid + 1;
  }
  return lo < ranges.length ? lo : 0;
}

/** The first match from `from` on, in the page's order; none (or `from` gone from it), -1. */
function firstFrom(ranges: readonly Range[], from: Range | undefined): number {
  if (!from?.startContainer.isConnected) return -1;
  const i = ranges.findIndex((r) => r.startContainer.isConnected && r.compareBoundaryPoints(Range.START_TO_START, from) >= 0);
  return i < 0 ? 0 : i;
}

/** Room kept at a view's bottom edge, as what's scrolled to stops clear of a fade (docs/design.md, Nothing under a fade). */
const EDGE = 24;

/**
 * The match in sight, at once: each box it's scrolled in that it isn't in sight in (clear of the find bar, `clear`), scrolled
 * to put it in its middle.
 */
function reveal(range: Range, root: Element, clear: number) {
  for (let el = range.startContainer.parentElement; el && el !== root.parentElement; el = el.parentElement) {
    const style = getComputedStyle(el);
    const down = el.scrollHeight > el.clientHeight && /auto|scroll/.test(style.overflowY);
    const across = el.scrollWidth > el.clientWidth && /auto|scroll/.test(style.overflowX);
    if (!down && !across) continue;
    const at = rectOf(range);
    const box = el.getBoundingClientRect();
    if (down && (at.top < Math.max(box.top, clear) || at.bottom > box.bottom - EDGE)) el.scrollTop += (at.top + at.bottom - box.top - box.bottom) / 2;
    if (across && (at.left < box.left || at.right > box.right)) el.scrollLeft += (at.left + at.right - box.left - box.right) / 2;
  }
}

/** Every page's matches, lit (CSS's highlights: nothing's added to the page), and each place's picked one over them. */
const lit = new Highlight();
const picked = new Highlight();
picked.priority = 1;
CSS.highlights.set("find", lit);
CSS.highlights.set("find-current", picked);

/**
 * Finds in the words shown in `root`: every match lit, the one picked over them, in sight under `clear` (its find bar's
 * bottom: what's over that is under the bar, or scrolled past).
 */
export function domFinder(root: Element, found: (found: Found) => void, clear: () => number): Finder {
  let query = "";
  let ranges: Range[] = [];
  let index = 0;
  const current = () => ranges[index];
  /** `next` lit, the one at `at` picked; what's found told, but as it stops (its tab's left: what it had is kept for its return). */
  const paint = (next: Range[], at: number, tell = true) => {
    for (const r of ranges) lit.delete(r);
    const was = current();
    if (was) picked.delete(was);
    ranges = next;
    index = Math.max(0, Math.min(at, ranges.length - 1));
    for (const r of ranges) if (r !== current()) lit.add(r);
    const now = current();
    if (now) picked.add(now);
    if (tell) found({ index, count: ranges.length, more: ranges.length === MOST });
  };
  const show = () => {
    const range = current();
    if (!range) return;
    reveal(range, root, clear());
    // A long chat's messages far from where it was are laid out once they're in sight, which can move this one: again then.
    requestAnimationFrame(() => {
      if (current() === range) reveal(range, root, clear());
    });
  };
  const pick = (next: Range[], from: From) => {
    if (typeof from === "number") return from;
    const here = from === "here" ? firstFrom(next, current()) : -1;
    return here >= 0 ? here : firstBelow(next, clear());
  };
  // Its words read once while nothing in it changes: what's typed finds in them again at once (a chat of 500 messages has
  // 40,000 text nodes). Read ahead while nothing's typed yet, as the find opens.
  let words: Words | null = null;
  const changed = new MutationObserver((records) => {
    if (records.some((r) => !(r.target instanceof Element ? r.target : r.target.parentElement)?.closest(".find-place"))) words = null;
  });
  changed.observe(root, { childList: true, subtree: true, characterData: true });
  const read = () => (words ??= wordsIn(root));
  const ahead = requestIdleCallback(() => {
    // Once a search is live, only refill an invalidated cache when updating the matches too (refresh below).
    if (!query) read();
  });
  return {
    search: (next, from, scroll) => {
      query = next;
      // Nothing typed (its bar just opened): nothing to read yet; it's read ahead while the page is idle.
      const matches = query.trim() ? matchesIn(read(), query) : [];
      paint(matches, pick(matches, from));
      if (scroll) show();
    },
    step: (forward) => {
      if (ranges.length === 0) return;
      paint(ranges, (index + (forward ? 1 : ranges.length - 1)) % ranges.length);
      show();
    },
    refresh: () => {
      if (words) return;
      const was = current();
      const matches = matchesIn(read(), query);
      const here = firstFrom(matches, was);
      paint(matches, here >= 0 ? here : index);
    },
    // What's lit in a page's words goes as its tab's left: shown again, its box is the page's again, found in anew.
    stop: () => {
      cancelIdleCallback(ahead);
      changed.disconnect();
      paint([], 0, false);
    },
  };
}
