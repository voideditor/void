import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import type { Found } from "../../shared/find";
import { useOwnEscape } from "../NameInput";
import { useStableCallbacks } from "../queries";
import { Tip } from "../Tip";
import { Keys } from "../ui/Keys";
import { browserFinder } from "./browser";
import { placeFinder, type Finder } from "./finder";
import { findState, placeFind, setFind, useFindState, type FindState } from "./state";

/** A place's find (docs/design.md, Find): its tab's state, where its bar goes, and what its bar does. */
export interface FindScope {
  key: string;
  state: FindState;
  /** Its anchor (FindPlace), under the place's bar: the place's root is its parent, and ⌘F there finds here. */
  anchor: (el: HTMLDivElement | null) => void;
  type: (query: string) => void;
  step: (forward: boolean) => void;
  close: () => void;
}

/**
 * A place's find, its tab's (`key`): while it's open, its finder finds in what the place shows (a browser tab's page, by its id,
 * `browser`). Opened (⌘F), from what's in sight; shown again (its tab, its column), put back as it was left: what was typed,
 * the match picked, nothing scrolled.
 */
export function useFind(key: string, browser?: string): FindScope {
  const state = useFindState(key);
  // Its anchor's element: always drawn where it is, so it's there for each effect (and its place draws nothing again for it).
  const place = useRef<HTMLDivElement | null>(null);
  const finder = useRef<Finder | null>(null);
  /** Its tab and whether its find was open, as it was last found in: just opened (⌘F), it finds from what's in sight. */
  const was = useRef({ key, open: state.open });
  // Before the frame, so what's found is lit, and counted, in the one it opens in.
  useLayoutEffect(() => {
    const opened = was.current.key === key && !was.current.open;
    was.current = { key, open: state.open };
    const anchor = place.current;
    const root = anchor?.parentElement;
    if (!state.open || !anchor || !root) return;
    const found = (what: Found) => setFind(key, what);
    const made = browser ? browserFinder(browser, found) : placeFinder(root, anchor, found);
    finder.current = made;
    let live = true;
    // Once the commit's done, still before the frame: what its tab shows is put in its place by effects after this one (a
    // chat's or a kept tab's box: KeptChats, kept.tsx).
    queueMicrotask(() => {
      const now = findState(key);
      if (live) made.search(now.query, opened ? "view" : now.index, opened);
    });
    // Its tab left with its find open (another shown, the column hidden): a terminal's or a page's lights stay with it.
    return () => {
      live = false;
      made.stop(findState(key).open);
      finder.current = null;
    };
  }, [key, state.open, browser]);
  const asked = () => setFind(key, { open: true, asked: findState(key).asked + 1 });
  const actions = useStableCallbacks({
    open: asked,
    // ⌘G with it closed opens it, as ⌘F does.
    step: (forward: boolean) => (findState(key).open ? finder.current?.step(forward) : asked()),
    type: (query: string) => {
      setFind(key, { query });
      finder.current?.search(query, "here", true);
    },
    close: () => setFind(key, { open: false, index: 0, count: 0, more: false }),
    anchor: (el: HTMLDivElement | null) => {
      place.current = el;
    },
  });
  useEffect(() => {
    const anchor = place.current;
    return anchor ? placeFind(anchor, actions) : undefined;
  }, [actions]);
  return { key, state, ...actions };
}

/** Which match of how many: "3/12"; "0/0" with none; past the most it finds, "3/10000+" (a terminal's "1000+", none picked). */
function countOf({ index, count, more }: Found): string {
  if (count === 0) return "0/0";
  const total = more ? `${count}+` : `${count}`;
  return index < 0 ? total : `${index + 1}/${total}`;
}

/** What ⌘F was answered with, each tab's: a find bar shown again (its tab's) doesn't take the focus; one asked for does. */
const answered = new Map<string, number>();

/**
 * A find's bar: what's typed, which match of how many, Previous, Next and ×. ↩ and ⇧↩ go on and back; Escape closes it. Its
 * buttons leave the focus in its field, to type on.
 */
export function FindBar({ find }: { find: FindScope }) {
  const { key, state, type, step, close } = find;
  const field = useRef<HTMLInputElement>(null);
  useOwnEscape(field); // In Settings, close Find without dismissing the page.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el?.isConnected || answered.get(key) === state.asked) return;
    answered.set(key, state.asked);
    el.focus({ preventScroll: true });
    el.select();
  }, [key, state.asked]);
  const keep = (event: { preventDefault: () => void }) => event.preventDefault();
  return (
    <div className="find-bar" role="search">
      <input
        ref={field}
        className="find-input"
        aria-label="Find"
        placeholder="Find"
        value={state.query}
        spellCheck={false}
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") step(!e.shiftKey);
          else if (e.key === "Escape") close();
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      />
      {state.query && (
        <span className="find-count" aria-live="polite">
          {countOf(state)}
        </span>
      )}
      <StepButton label="Previous match" keys="⇧↩" off={state.count === 0} onPointerDown={keep} onClick={() => step(false)}>
        <ChevronUp size={14} />
      </StepButton>
      <StepButton label="Next match" keys="↩" off={state.count === 0} onPointerDown={keep} onClick={() => step(true)}>
        <ChevronDown size={14} />
      </StepButton>
      <button type="button" className="icon-button small" aria-label="Close" onPointerDown={keep} onMouseDown={keep} onClick={close}>
        <X size={12} />
      </button>
    </div>
  );
}

function StepButton({ label, keys, off, onPointerDown, onClick, children }: { label: string; keys: string; off: boolean; onPointerDown: (event: { preventDefault: () => void }) => void; onClick: () => void; children: ReactNode }) {
  return (
    <Tip label={<>{label}<Keys keys={keys} className="tip-keys" /></>} side="bottom">
      <button type="button" className="icon-button small" aria-label={label} disabled={off} onPointerDown={onPointerDown} onMouseDown={onPointerDown} onClick={onClick}>
        {children}
      </button>
    </Tip>
  );
}

/** Bars over a place's own content (Changes', a pull request's parts, Files' open files, a run's): its bar goes under them. */
const BARS = ".bar, .tab-bar, .review-bar, .file-tabs";

/** How far under the anchor's place the bars over its content (a tab's own) end: the anchor's moved down that far. */
function underBars(anchor: HTMLElement): number {
  const root = anchor.parentElement;
  if (!root) return 0;
  const top = anchor.getBoundingClientRect().top - (parseFloat(anchor.style.top) || 0);
  const right = root.getBoundingClientRect().right;
  let bottom = top;
  for (const bar of root.querySelectorAll(BARS)) {
    const at = bar.getBoundingClientRect();
    if (!anchor.contains(bar) && at.height > 0 && at.top <= bottom + 1 && at.bottom > bottom && at.right >= right - 1) bottom = at.bottom;
  }
  return Math.round(bottom - top);
}

/**
 * Where a place's find bar goes (`region`: the main area's, or the column's), under its bar, at its top right; under a tab's
 * own bars too, kept there as they come and go. `bar`: false where it's drawn elsewhere (a browser tab's, under its toolbar).
 */
export function FindPlace({ find, region, bar = true }: { find: FindScope; region: "main" | "side"; bar?: boolean }) {
  const { state, anchor } = find;
  const shown = bar && state.open;
  const own = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = own.current;
    const root = el?.parentElement;
    if (!shown || !el || !root) return;
    const settle = () => {
      el.style.top = `${underBars(el)}px`;
    };
    settle();
    const sizes = new ResizeObserver(settle);
    sizes.observe(root);
    return () => sizes.disconnect();
  }, [shown, find.key, state.count, state.index]);
  const place = (el: HTMLDivElement | null) => {
    own.current = el;
    anchor(el);
  };
  return (
    <div className="find-place" data-region={region} ref={place}>
      {shown && <FindBar find={find} />}
    </div>
  );
}

/** A place's find, all of it (FindPlace), for its tab: `id`, a key of its own. */
export function Find({ id, region }: { id: string; region: "main" | "side" }) {
  const find = useFind(id);
  return <FindPlace find={find} region={region} />;
}
