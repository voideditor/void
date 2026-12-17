import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { keepHeights, scrollQuietly } from "./scroll";

// Views kept as they were left (docs/design.md, As it was left): each drawn into a box of its own, out of the page while
// another shows, laid out no more but kept up to date; shown again, it's put back as it was, not drawn again: what's picked,
// folded, opened and typed in it, and where each part of it was scrolled.

/** Whether a view's shown, not kept out of sight: one kept so reads nothing again till it's shown (its polls wait). */
const Shown = createContext(true);
export const useShown = () => useContext(Shown);

/** Each box's parts scrolled since it was made (a scroll doesn't bubble: it's caught on its way down). */
const scrolled = new WeakMap<HTMLElement, Set<Element>>();
/** Where they were scrolled as their box went out of the page, and whether that was their bottom. */
const left = new WeakMap<HTMLElement, Map<Element, { top: number; left: number; bottom: boolean }>>();

function keptBox(className: string): HTMLDivElement {
  const box = Object.assign(document.createElement("div"), { className });
  const parts = new Set<Element>();
  scrolled.set(box, parts);
  box.addEventListener("scroll", (e) => e.target instanceof Element && parts.add(e.target), { capture: true, passive: true });
  return box;
}

/** A box each for `ids`, made as an id's first there, gone once it isn't. */
export function useBoxes(ids: readonly string[], className = "kept-view") {
  const [boxes] = useState(() => new Map<string, HTMLDivElement>());
  for (const id of ids) if (!boxes.has(id)) boxes.set(id, keptBox(className));
  for (const id of boxes.keys()) if (!ids.includes(id)) boxes.delete(id);
  return boxes;
}

/** What's shown: one, or one in each half of a split column (docs/design.md, The side column). */
type Front = string | readonly string[] | undefined;
const frontOf = (shown: Front): readonly string[] => (typeof shown === "string" ? [shown] : (shown ?? []));

/**
 * The views shown last (`kept`), the shown ones first, `most` at most, each kept while it's there (`exists`); and their boxes,
 * one made as a view's first kept, gone once it isn't.
 */
export function useKept(shown: Front, exists: (id: string) => boolean, most: number, className?: string) {
  const [ids, setIds] = useState<string[]>([]);
  const front = frontOf(shown);
  // Those gone since (a tab closed) take no room from those still there.
  if (front.some((id, i) => ids[i] !== id)) setIds([...front, ...ids.filter((id) => !front.includes(id) && exists(id))].slice(0, most));
  const kept = ids.filter(exists);
  return { kept, boxes: useBoxes(kept, className) };
}

/**
 * Where its parts were scrolled, as its box goes out of the page. One not in it now is kept in mind: it may be in a box of its
 * own that's out of it (a part of a tab, behind another), which remembers it meanwhile. Its chats' messages kept as tall as they
 * are (keepHeights), so it's laid out as it was when it's back.
 */
function remember(box: HTMLElement) {
  keepHeights(box);
  const at = new Map<Element, { top: number; left: number; bottom: boolean }>();
  for (const part of scrolled.get(box) ?? []) {
    if (box.contains(part) && (part.scrollTop || part.scrollLeft)) at.set(part, { top: part.scrollTop, left: part.scrollLeft, bottom: part.scrollHeight - part.clientHeight - part.scrollTop <= 1 });
  }
  left.set(box, at);
}

/** Its parts back where they were scrolled, once it's back in the page: one at its bottom at its bottom still, as it may have grown since. */
function restore(box: HTMLElement) {
  for (const [part, at] of left.get(box) ?? []) {
    if (part instanceof HTMLElement && box.contains(part)) scrollQuietly(part, at.bottom ? part.scrollHeight - part.clientHeight : at.top, at.left);
  }
}

/**
 * Where a kept view's box goes while it's shown: in the page, the others out of it, its parts back where they were scrolled.
 * Before the views it holds in the page, so its effects put the box in the page before theirs run, which measure it.
 */
export function KeptPlace({ box }: { box: HTMLDivElement | null }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = place.current;
    if (!el) return;
    for (const child of Array.from(el.children)) if (child !== box) child.remove();
    if (!box) return;
    if (box.parentNode !== el) {
      el.appendChild(box);
      restore(box);
    }
    // Before another shows in its place (as it's being committed), or the place goes: where its parts are scrolled.
    return () => remember(box);
  }, [box]);
  return <div className="kept-place" ref={place} />;
}

/**
 * Views kept drawn at the window's top (`kept`), each into its box: as `view` draws it while it can (its page is one shown),
 * else as it was last drawn; those `shown` each in its place (KeptPlace) in the page.
 */
export function KeptViews({ kept, boxes, shown, view }: { kept: readonly string[]; boxes: Map<string, HTMLDivElement>; shown: Front; view: (id: string) => ReactNode }) {
  const [last] = useState(() => new Map<string, ReactNode>());
  const front = frontOf(shown);
  for (const id of last.keys()) if (!kept.includes(id)) last.delete(id);
  return kept.map((id) => {
    const now = view(id);
    if (now !== undefined) last.set(id, now);
    const box = boxes.get(id);
    return box && last.has(id) && createPortal(<Shown.Provider value={front.includes(id)}>{last.get(id)}</Shown.Provider>, box, id);
  });
}

/**
 * Views switched between in one place, `shown` of those drawn so far (`ids`), each kept as it was left while another shows (a
 * box each, out of the page meanwhile): a tab's parts, its open files, its list under a page opened from it.
 */
export function Kept({ ids, shown, view }: { ids: readonly string[]; shown: string | null; view: (id: string) => ReactNode }) {
  const boxes = useBoxes(ids);
  // Shown only while what it's in is.
  const outer = useShown();
  return (
    <>
      <KeptPlace box={(shown !== null && boxes.get(shown)) || null} />
      {ids.map((id) => {
        const box = boxes.get(id);
        return box && createPortal(<Shown.Provider value={outer && id === shown}>{view(id)}</Shown.Provider>, box, id);
      })}
    </>
  );
}

/** The parts of a view drawn so far, `shown` among them as it's first shown, each kept from then on (Kept) while it's `there`. */
export function useDrawn<T extends string>(shown: T | null, there?: readonly T[]): T[] {
  const [drawn, setDrawn] = useState<readonly T[]>([]);
  const now = drawn.filter((part) => !there || there.includes(part));
  if (shown !== null && !now.includes(shown)) now.push(shown);
  if (now.length !== drawn.length || now.some((part, i) => part !== drawn[i])) setDrawn(now);
  return now;
}
