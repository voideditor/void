import { Component, createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { scrollerOf, scrollQuietly } from "./scroll";

// A long list draws what's near its view, never all of it (docs/design.md, Nothing freezes): what a frame takes goes by how
// much the view shows, not by how long the list is. Each part of it is a Near: its room alone, as tall as what's in it was, or
// is likely to be, till it's near. What's in view is drawn in the frame it comes in; what's within a view's height of it, a
// little a frame after; what's far from it is put away, its room kept. What's in view never moves as what's over it is drawn.

/** How far from the view parts are drawn ahead, and how far they're kept once drawn, in its heights. */
const AHEAD = 1;
const KEPT = 4;
/** How long a frame may go on drawing ahead, in ms: the rest waits for the next. */
const SLICE = 5;
/** Past this many, a list's parts are in sections of as many: one of thousands is a few dozen rooms, but for those near. */
const SECTION = 100;
/** Rows drawn together, of a list of rows all as tall (NearRows). */
const RUN = 20;

interface Part {
  el: HTMLElement;
  /** What it shows: its room's kept by it. */
  id: object;
  drawn: boolean;
  draw: (drawn: boolean) => void;
  /** What's in it, in words: found in (⌘F) though it isn't drawn. */
  words?: (() => string) | undefined;
}

/** Where a box is on the screen. */
interface Span {
  top: number;
  bottom: number;
}

const spanOf = (el: Element): Span => el.getBoundingClientRect();

/** Whether what's in `el` is the user's now, however far: where they're typing, words they've selected, the match a find is on. */
function inUse(el: Element): boolean {
  const selected = getSelection();
  if (el.contains(document.activeElement) || (selected && !selected.isCollapsed && selected.containsNode(el, true))) return true;
  return [...(CSS.highlights.get("find-current") ?? [])].some(({ startContainer }) => el.contains(startContainer));
}

/** Each part's view, by its element. */
const views = new WeakMap<Element, NearView>();

/** What a part that isn't drawn would say, and what draws it, where it is: for what finds in the page's words (find/dom.ts). Null for any other element. */
export function undrawnAt(el: Element): { words: () => string; draw: () => void } | null {
  const view = views.get(el);
  const part = view?.partOf(el);
  return view && part?.words && !part.drawn ? { words: part.words, draw: () => view.draw(part) } : null;
}

/** The part `node` is in (or is), the innermost, if it's in the page, drawn. */
export function partRound(node: Node): Element | null {
  let at = node instanceof Element ? node : node.parentElement;
  while (at && !views.has(at)) at = at.parentElement;
  return at?.isConnected && !at.hasAttribute("data-room") ? at : null;
}

/** The parts of what's scrolled in one box. */
export class NearView {
  private readonly parts = new Map<Element, Part>();
  /** What the parts are in, each a run of them down the page: how many. */
  private readonly runs = new Map<Element, number>();
  private readonly rooms = new WeakMap<object, number>();
  private readonly sizes = new ResizeObserver(() => this.soon());
  private view: HTMLElement | null = null;
  private frame = 0;
  /** A part's to be gone to first (`hold`, `draw`): drawing what's in view before is for nothing. */
  private held = false;
  /** The section each of a great many parts is in, by what each shows (NearParts). */
  private readonly sections = new WeakMap<object, object>();

  /** `keep`: a part never put away (what's typed in it would go with it). */
  constructor(private readonly keep: (el: Element) => boolean = () => false) {}

  /** A part there from now on, till what this gives is called: drawn at once if it's in view. */
  add(part: Part): () => void {
    const run = part.el.parentElement;
    if (!run) return () => {};
    if (!this.view) this.watch(scrollerOf(run));
    this.parts.set(part.el, part);
    views.set(part.el, this);
    if (!this.runs.has(run)) this.sizes.observe(run);
    this.runs.set(run, (this.runs.get(run) ?? 0) + 1);
    if (!this.held && !part.drawn && this.view) {
      const [at, view] = [spanOf(part.el), spanOf(this.view)];
      if (at.bottom > view.top && at.top < view.bottom) this.set(part, true);
    }
    this.soon();
    return () => {
      this.parts.delete(part.el);
      const left = (this.runs.get(run) ?? 1) - 1;
      if (left > 0) return void this.runs.set(run, left);
      this.runs.delete(run);
      this.sizes.unobserve(run);
      if (this.parts.size === 0) this.watch(null);
    };
  }

  /** What a section's parts will show, once it's drawn: gone to, it is first. */
  inSection(section: object, items: readonly object[]): void {
    for (const item of items) this.sections.set(item, section);
  }

  partOf(el: Element): Part | undefined {
    return this.parts.get(el);
  }

  /** Whether the part that shows `id` is drawn. */
  has(id: object): boolean {
    return [...this.parts.values()].some((part) => part.id === id && part.drawn);
  }

  /** What the part `el` is in shows (the innermost). */
  holding(el: Element | null): object | undefined {
    for (let at = el; at; at = at.parentElement) {
      const part = this.parts.get(at);
      if (part) return part.id;
    }
    return undefined;
  }

  /** How tall what a part shows was as it was last drawn, if it's been. */
  roomOf(id: object): number | undefined {
    return this.rooms.get(id);
  }

  /** Nothing's drawn till a part's gone to (`goTo`): what's about to be in view isn't known yet. */
  hold(): void {
    this.held = true;
  }

  /** What's in view drawn, in this frame: as it's scrolled, or what's in view changes (a file folded). */
  readonly look = (): void => {
    if (this.held || !this.view?.clientHeight) return;
    // Drawn, they can be shorter than their rooms were, others in view then.
    for (let parts = this.blank(this.view); parts.length > 0; parts = this.blank(this.view)) this.change(parts, true);
    this.soon();
  };

  /** A part drawn, where it is, and nothing else with it (none of its own parts): what's to be in view isn't known yet. */
  draw(part: Part): void {
    const { held } = this;
    this.held = true;
    if (!part.drawn) this.change([part], true);
    this.held = held;
  }

  /** The part that shows `id` at the view's top, or as near it as the list goes, drawn with all that's in view then, in this frame. */
  goTo(id: object | undefined): void {
    let part: Part | undefined;
    for (const one of [id && this.sections.get(id), id]) {
      if (!one) continue;
      part = [...this.parts.values()].find((p) => p.id === one);
      if (part) this.draw(part);
    }
    this.held = false;
    const { view } = this;
    if (!part || !view) return this.look();
    // Drawn, what's in view can be shorter or taller than its room was, and the list's end, where a part can't get to its top, moves.
    for (let tries = 0; tries < 4; tries++) {
      const off = spanOf(part.el).top - spanOf(view).top;
      const was = view.scrollTop;
      if (Math.abs(off) >= 0.5) view.scrollTop += off;
      this.look();
      if (view.scrollTop === was) break;
    }
  }

  private watch(view: HTMLElement | null): void {
    this.view?.removeEventListener("scroll", this.look);
    if (this.view) this.sizes.unobserve(this.view);
    this.view = view;
    if (view) {
      view.addEventListener("scroll", this.look, { passive: true });
      this.sizes.observe(view);
      return;
    }
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  /** The parts between two heights on the screen, run by run, from the top: found by halves, so a long list's others aren't looked at. */
  private between({ top, bottom }: Span): Part[] {
    const found: Part[] = [];
    for (const run of this.runs.keys()) {
      // In what isn't laid out itself (a message far up a long chat): asked where it is, it would be, all of it.
      if (!run.checkVisibility({ contentVisibilityAuto: true })) continue;
      const { children } = run;
      let [low, high] = [0, children.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        const el = children[middle];
        if (el && spanOf(el).bottom <= top) low = middle + 1;
        else high = middle;
      }
      for (let i = low; i < children.length; i++) {
        const el = children[i];
        if (!el || spanOf(el).top >= bottom) break;
        const part = this.parts.get(el);
        if (part) found.push(part);
      }
    }
    return found;
  }

  /** The parts in view that aren't drawn yet. */
  private blank(view: HTMLElement): Part[] {
    return this.between(spanOf(view)).filter((part) => !part.drawn);
  }

  /** What's drawn ahead next: of the parts within AHEAD of the view, not drawn yet, the nearest to it. */
  private waiting(view: HTMLElement): Part | undefined {
    const { top, bottom } = spanOf(view);
    const away = (bottom - top) * AHEAD;
    const off = (part: Part) => {
      const at = spanOf(part.el);
      return Math.max(at.top - bottom, top - at.bottom, 0);
    };
    let [nearest, least]: [Part | undefined, number] = [undefined, Infinity];
    for (const part of this.between({ top: top - away, bottom: bottom + away })) {
      if (part.drawn || off(part) >= least) continue;
      [nearest, least] = [part, off(part)];
    }
    return nearest;
  }

  private set(part: Part, drawn: boolean): void {
    // Its room's as tall as it was, put away (read before anything changes).
    if (part.drawn && !drawn) this.rooms.set(part.id, part.el.offsetHeight);
    Object.assign(part, { drawn });
    part.draw(drawn);
  }

  /** Parts drawn, or put away, in this frame, what's at the view's top kept where it is. */
  private change(parts: Part[], drawn: boolean): void {
    const back = this.steady();
    if (!drawn) for (const part of this.parts.values()) if (part.drawn && parts.some(({ el }) => el !== part.el && el.contains(part.el))) this.rooms.set(part.id, part.el.offsetHeight);
    flushSync(() => parts.forEach((part) => this.set(part, drawn)));
    back();
  }

  /** Puts what's at the view's top (the innermost part there) back where it is now, once what's over it has changed. The list's very top stays shown: what's new there is seen. */
  steady(): () => void {
    const { view } = this;
    if (!view?.scrollTop) return () => {};
    const { top, bottom } = spanOf(view);
    let at: { el: Element; top: number } | undefined;
    for (const { el } of this.between({ top, bottom })) {
      const own = spanOf(el).top;
      if (!at || (own <= top ? own >= at.top : at.top > top && own < at.top)) at = { el, top: own };
    }
    return () => {
      // The view itself moved (its tab dragged to the column's other half): it's scrolled as it was already (kept.tsx).
      const moved = at?.el.isConnected && spanOf(view).top === top ? spanOf(at.el).top - at.top : 0;
      if (Math.abs(moved) >= 0.5) scrollQuietly(view, view.scrollTop + moved);
    };
  }

  /** What's near drawn, and what's far put away, from the next frame on. */
  private soon(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      if (this.held || !this.view?.clientHeight) return;
      const until = performance.now() + SLICE;
      const { view } = this;
      let part = this.waiting(view);
      for (; part && performance.now() < until; part = this.waiting(view)) this.change([part], true);
      if (part) this.soon();
      else this.tidy(view);
    });
  }

  /** What's far from the view put away, a few parts at a time. */
  private tidy(view: HTMLElement): void {
    const { top, bottom } = spanOf(view);
    const away = (bottom - top) * KEPT;
    const far = [...this.parts.values()].filter(({ el, drawn }) => {
      if (!drawn) return false;
      const at = spanOf(el);
      return (at.bottom < top - away || at.top > bottom + away) && !inUse(el) && !this.keep(el);
    });
    if (far.length === 0) return;
    this.change(far.slice(0, 8), false);
    if (far.length > 8) this.soon();
  }
}

/** The view a list's parts are near to or not. */
const NearTo = createContext<NearView | null>(null);

/** What's in view stays where it is as the list round it's drawn anew (read again: an agent at work, a file over it longer now). */
class Steady extends Component<{ view: NearView; children: ReactNode }> {
  override getSnapshotBeforeUpdate(): () => void {
    return this.props.view.steady();
  }
  override componentDidUpdate(_props: unknown, _state: unknown, back: () => void): void {
    back();
  }
  override render(): ReactNode {
    return this.props.children;
  }
}

interface NearPartsProps<T> {
  items: readonly T[];
  /** What an item's likely to take, till it's drawn; and what's in it, in words. */
  roomOf: (item: T) => number;
  wordsOf?: ((item: T) => string) | undefined;
  /** The box they're in, and their sections'. */
  className?: string | undefined;
  /** An item, drawn: a Near of its own. */
  children: (item: T, i: number) => ReactNode;
}

const sectionIds = new WeakMap<object, object>();
/** A section's own, by the first in it: the same from one drawing to the next, as its room's kept by it. */
function sectionOf(first: object): object {
  let id = sectionIds.get(first);
  if (!id) sectionIds.set(first, (id = {}));
  return id;
}

/** `items`, one under the other, each a part of the list they're in (NearList), or of one of its parts: a great many, in sections. */
export function NearParts<T extends object>({ items, roomOf, wordsOf, className, children }: NearPartsProps<T>) {
  const view = useContext(NearTo);
  const sections = useMemo(() => {
    const starts = items.length > SECTION ? items.filter((_, i) => i % SECTION === 0) : [];
    return starts.map((first, i) => ({ id: sectionOf(first), first: i * SECTION, items: items.slice(i * SECTION, (i + 1) * SECTION) }));
  }, [items]);
  useLayoutEffect(() => {
    for (const { id, items } of sections) view?.inSection(id, items);
  }, [view, sections]);
  if (sections.length === 0) return <div className={className}>{items.map(children)}</div>;
  return (
    <div className={className}>
      {sections.map(({ id, first, items }) => (
        <Near key={first} id={id} className={className} room={items.reduce((sum, item) => sum + roomOf(item), 0)} words={wordsOf && (() => items.map(wordsOf).join("\n"))}>
          {() => items.map((item, i) => children(item, first + i))}
        </Near>
      ))}
    </div>
  );
}

/** A long list's `items` (NearParts), only those near `view` drawn. */
export function NearList<T extends object>({ view, ...props }: NearPartsProps<T> & { view: NearView }) {
  return (
    <NearTo.Provider value={view}>
      <Steady view={view}>
        <NearParts {...props} />
      </Steady>
    </NearTo.Provider>
  );
}

interface NearProps {
  /** What it shows. */
  id: object;
  /** How tall it's likely to be: its room till it's drawn, then as tall as it was. */
  room: number;
  words?: (() => string) | undefined;
  className?: string | undefined;
  /** The file it's of, if it is one's. */
  path?: string;
  children: () => ReactNode;
}

/**
 * A part of a long list: `children`, once it's near the view (NearTo); till then its room. A part can have parts of its own (a
 * file's row and its lines), drawn as each is near.
 */
export function Near({ id, room, words, className, path, children }: NearProps) {
  const view = useContext(NearTo);
  const box = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [part] = useState<Omit<Part, "el">>(() => ({ id, drawn: false, draw: setDrawn }));
  useLayoutEffect(() => void Object.assign(part, { id, words }), [part, id, words]);
  useLayoutEffect(() => (view && box.current ? view.add(Object.assign(part, { el: box.current })) : undefined), [view, part]);
  const shown = drawn || !view;
  return (
    <div ref={box} className={className} data-path={path} data-room={shown ? undefined : ""} style={shown ? undefined : { height: view.roomOf(id) ?? room }}>
      {shown && children()}
    </div>
  );
}

/** Some rows of a long list in a row: which is its first. */
export interface Run<T> {
  first: number;
  items: readonly T[];
}

export const runsOf = <T,>(items: readonly T[]): Run<T>[] => Array.from({ length: Math.ceil(items.length / RUN) }, (_, i) => ({ first: i * RUN, items: items.slice(i * RUN, (i + 1) * RUN) }));

/** A long list of rows all as tall (`height`), some drawn at a time (`runsOf`), those near `view`. `wordsOf` one, its words. */
export function NearRows<T>({ view, runs, height, wordsOf, className, children }: { view: NearView; runs: readonly Run<T>[]; height: number; wordsOf?: (item: T) => string; className?: string; children: (item: T, i: number) => ReactNode }) {
  const roomOf = (run: Run<T>) => run.items.length * height;
  const words = wordsOf && ((run: Run<T>) => run.items.map(wordsOf).join("\n"));
  return (
    <NearList view={view} items={runs} roomOf={roomOf} wordsOf={words} className={className}>
      {(run) => <Near key={run.first} id={run} room={roomOf(run)} words={words && (() => words(run))} className={className}>{() => run.items.map((item, i) => children(item, run.first + i))}</Near>}
    </NearList>
  );
}
