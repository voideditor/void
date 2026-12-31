import { ArrowLeft, type LucideIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useLayoutEffect, useRef, type ReactNode, type UIEvent } from "react";
import { Find } from "../find/FindBar";
import { light } from "../ui/light";
import { Tip } from "../Tip";

export interface Section<Id extends string> {
  id: Id;
  heading?: ReactNode;
  headingClass?: string;
  label: string;
  /** Its mark before its name in the nav, as a sidebar row's (the redesign's, Dec 20: its nav's icons). */
  icon: LucideIcon;
  /** The first of a group of them in the nav: a little room over it. */
  apart?: boolean;
  /** Its own cards (Team's teams, Plugins' groups): its settings not put in one. */
  bare?: boolean;
  /** At the right of its title (the two archives’ Delete all). */
  action?: ReactNode;
  /** Not in the nav and no title of its own: Project settings' last, Delete project. */
  unlisted?: boolean;
  content: ReactNode;
}

/**
 * What a link points at in its section (SettingsModal's placeOf): brought in sight where it's out of it (bringIn); the button
 * it asks to press given the focus (`focus`: Enter presses it); lit (Lit: ui.css's `[data-linked]`) only where nothing in it
 * says which it is (`lit`: a project's row, from its menus' Project settings).
 */
export interface Part {
  selector: string;
  lit?: boolean;
  focus?: boolean;
}

interface PageProps<Id extends string> {
  findId: string;
  sections: Section<Id>[];
  shown: Id;
  part: Part | null;
  onShownChange: (section: Id) => void;
  unsaved: boolean;
}

const sectionAt = (view: HTMLElement, id: string) => view.querySelector<HTMLElement>(`[data-section="${CSS.escape(id)}"]`);
const topOf = (view: HTMLElement, el: HTMLElement) => el.getBoundingClientRect().top - view.getBoundingClientRect().top;
const middleOf = (el: HTMLElement) => {
  const box = el.getBoundingClientRect();
  return box.top + box.height / 2;
};

/** Whether `el` is all in `view`'s sight, clear of its fades (its scroll padding: docs/design.md, Nothing under a fade). */
export function inSight(view: HTMLElement, el: HTMLElement): boolean {
  const box = el.getBoundingClientRect();
  const port = view.getBoundingClientRect();
  const style = getComputedStyle(view);
  return box.top >= port.top + (parseFloat(style.scrollPaddingTop) || 0) && box.bottom <= port.bottom - (parseFloat(style.scrollPaddingBottom) || 0);
}

/**
 * `el`, out of `view`'s sight (or `always`: what a link points at), its middle brought to the page's middle (as near as the
 * page scrolls; at once); taller than the page, its top to the page's top (just under its fade).
 */
export function bringIn(view: HTMLElement, el: HTMLElement, always = false) {
  if (!always && inSight(view, el)) return;
  const padding = parseFloat(getComputedStyle(view).scrollPaddingTop) || 0;
  view.scrollTop += el.getBoundingClientRect().height > view.clientHeight - padding ? topOf(view, el) - padding : middleOf(el) - middleOf(view);
}

/** `el`, in Settings' page, brought in sight and lit (Lit): where the user's come back to. */
export function showLit(el: HTMLElement) {
  const view = el.closest<HTMLElement>(".settings-page");
  if (view) bringIn(view, el);
  light(el);
}

/** `el`, in Settings' page, brought in sight and focused, its outline saying so as a field's does (Team's Add a member's invite link). */
export function showFocused(el: HTMLElement) {
  const view = el.closest<HTMLElement>(".settings-page");
  if (view) bringIn(view, el);
  el.focus({ preventScroll: true });
}

/**
 * Back, Settings' one way out but Escape: no × (the user's call, Dec 19: "there shouldnt be an x button in settings"). With a
 * provider's sign-in typed but not saved, never dimmed (Mathew's call, Dec 31: "in place never disabled"): its tooltip says
 * why it won't close, and a click goes to it (SettingsModal's onOpenChange).
 */
function SettingsExit({ unsaved }: { unsaved: boolean }) {
  const exit = (
    <Dialog.Close asChild>
      <button type="button" className="page-back">
        <ArrowLeft size={14} />
        <span className="label">Back</span>
      </button>
    </Dialog.Close>
  );
  return unsaved ? <Tip label="Save or cancel first">{exit}</Tip> : exit;
}

/**
 * The column of sections, Back atop them (the user's call, Dec 19: "shouldnt Back be in the sidebar not the top bar?"), the
 * one shown chosen. Their rows' hit areas meet across the room between them (`.settings-nav-item::after`), so the pointer's
 * always on one or the next (the user's call, Dec 31: "there shouldn't be an empty gap where you can't click between these").
 */
function SettingsNav<Id extends string>({ sections, shown, unsaved, onChoose }: { sections: Section<Id>[]; shown: Id; unsaved: boolean; onChoose: (id: Id) => void }) {
  return (
    <nav className="page-nav settings-nav" aria-label="Sections">
      <div className="titlebar" />
      <SettingsExit unsaved={unsaved} />
      {sections.map((s, i) => (
        <button
          key={s.id}
          type="button"
          className="settings-nav-item"
          data-apart={s.apart || undefined}
          data-end={sections[i + 1]?.apart || undefined}
          data-state={s.id === shown ? "active" : "inactive"}
          aria-current={s.id === shown || undefined}
          onClick={() => onChoose(s.id)}
        >
          <s.icon size={14} />
          <span className="label">{s.label}</span>
        </button>
      ))}
    </nav>
  );
}

/** A section: its title (and what's at its right: Delete all), then its settings in a rounded card, a hairline between its rows
 * (the user's call, Dec 20); Team's and Plugins' cards their own. */
function SectionView<Id extends string>({ section: s, state, hidden }: { section: Section<Id>; state: string; hidden?: boolean }) {
  return (
    <section className="settings-section" data-section={s.id} data-state={state} aria-label={s.label} hidden={hidden}>
      {!s.unlisted && <h2 className={s.headingClass ?? "settings-heading"}>{s.heading ?? s.label}</h2>}
      {s.action && <div className="settings-heading-action">{s.action}</div>}
      {s.bare ? s.content : <div className="settings-card">{s.content}</div>}
    </section>
  );
}

/** How long what a link points at may take to come (its section still being read), shown as it does. */
const PART_WAIT = 3000;

/**
 * Settings: a page for each section (the user's call, Dec 31: "each of these tabs should be its own thing. It shouldn't just be
 * one scrollable page"), the one chosen in the nav shown alone, scrolled on its own: from its top the first time, then where it
 * was left (chosen again while it's shown, its top); the others kept as they are (a provider's sign-in half typed, the plugins
 * searched), out of sight. `part`, what a link points at (Part), shown as it's there, which may be a moment after its page
 * (still being read): then the page is the section's own again, so opened again, Settings shows it as it was left.
 */
export function SettingsPages<Id extends string>({ findId, sections, shown, part, onShownChange, unsaved }: PageProps<Id>) {
  const page = useRef<HTMLDivElement>(null);
  // Where each page was left, kept as it's scrolled (`keepScroll`): read as it's left, the next page already in its place, it
  // was cut short by that page's height, a short one's (About) putting a page left at its end back at its top.
  const scrolls = useRef(new Map<Id, number>());
  const before = useRef(shown);
  const keepScroll = (e: UIEvent<HTMLDivElement>) => void scrolls.current.set(before.current, e.currentTarget.scrollTop);
  // The part a link points at, till it's shown (or it's waited long enough), in the page then shown.
  const pending = useRef<{ part: Part; shown: Id; at: number } | null>(null);
  useLayoutEffect(() => {
    const view = page.current;
    if (!view || before.current === shown) return;
    before.current = shown;
    view.scrollTop = scrolls.current.get(shown) ?? 0;
  }, [shown]);
  const choose = (id: Id) => {
    const view = page.current;
    // Chosen again while it's shown: its top. Kept as it's left too, its scroll in this very frame not told yet.
    if (view && id === shown) view.scrollTop = 0;
    if (view) scrolls.current.set(shown, view.scrollTop);
    onShownChange(id);
  };
  useLayoutEffect(() => {
    const view = page.current;
    if (!view) return;
    const showPart = () => {
      const want = pending.current;
      if (!want) return;
      if (performance.now() - want.at > PART_WAIT) return void (pending.current = null);
      const el = sectionAt(view, want.shown)?.querySelector<HTMLElement>(want.part.selector);
      if (!el) return;
      pending.current = null;
      bringIn(view, el, true);
      if (want.part.focus) el.focus({ preventScroll: true });
      if (want.part.lit) light(el);
    };
    if (part) pending.current = { part, shown, at: performance.now() };
    showPart();
    if (part) onShownChange(shown);
    if (!pending.current) return;
    const watch = new MutationObserver(showPart);
    watch.observe(view, { childList: true, subtree: true });
    const stop = setTimeout(() => watch.disconnect(), PART_WAIT);
    return () => {
      watch.disconnect();
      clearTimeout(stop);
    };
  }, [shown, part, onShownChange]);
  return (
    <>
      <SettingsNav sections={sections} shown={shown} unsaved={unsaved} onChoose={choose} />
      <div className="page-main">
        <div className="titlebar" />
        <Find id={findId} region="main" />
        <div className="settings-page" ref={page} onScroll={keepScroll}>
          {sections.map((s) => <SectionView key={s.id} section={s} state={s.id === shown ? "active" : "inactive"} hidden={s.id !== shown} />)}
        </div>
      </div>
    </>
  );
}

/** Where the line that picks the section in view is, down the page: a divider's height (ui.css's .divider). */
const LINE = 36;

/** The section across the line: the last whose top is above it; once scrolled to the end, the last. */
function sectionAcross<Id extends string>(view: HTMLElement, sections: Section<Id>[]) {
  const end = view.scrollTop >= view.scrollHeight - view.clientHeight - 1;
  const line = view.getBoundingClientRect().top + (end ? view.clientHeight : LINE);
  return sections.filter((s) => (sectionAt(view, s.id)?.getBoundingClientRect().top ?? Infinity) < line).at(-1)?.id ?? sections.at(0)?.id;
}

/**
 * Project settings: every section, one under the other in a page that scrolls (the user's call, Dec 31: "this should
 * obviously be a single page"), beside a column of them, the one in view chosen. Choosing one scrolls to it, as does showing
 * one (as it opens), and it stays chosen until the page is scrolled from there. `part`, a part of the one shown that a link
 * points at: its middle at the page's middle, or as near as the page scrolls, lit if it's to be.
 */
export function SettingsScroll<Id extends string>({ findId, sections, shown, part, onShownChange, unsaved }: PageProps<Id>) {
  const page = useRef<HTMLDivElement>(null);
  const inView = useRef<Id | null>(null);
  // The one last scrolled to here, where that left it in the view and down the page: while it's still there, it stays chosen
  // (the last few can't reach the page's top, where the one in view would be another).
  const scrolledTo = useRef<{ id: Id; part: Part | null; top: number; at: number } | null>(null);
  // And it's kept there as the sections over it change height (still loading), until something's done in the page.
  const keeping = useRef(false);
  // The part a link points at, till it's lit.
  const toLight = useRef<Part | null>(null);
  // A section: its top just under the page's top fade (the page's scroll padding, styles.css). A part a link points at: its
  // middle at the page's middle, as near as the page scrolls.
  const scrollTo = (id: Id, within: Part | null = null) => {
    const view = page.current;
    const target = view && sectionAt(view, id);
    if (!view || !target) return;
    inView.current = id;
    const shownPart = within ? target.querySelector<HTMLElement>(within.selector) : null;
    view.scrollTop += shownPart ? middleOf(shownPart) - middleOf(view) : topOf(view, target) - (parseFloat(getComputedStyle(view).scrollPaddingTop) || 0);
    if (shownPart && within && toLight.current === within) {
      toLight.current = null;
      if (within.lit) light(shownPart);
    }
    scrolledTo.current = { id, part: within, top: topOf(view, target), at: topOf(view, target) + view.scrollTop };
    keeping.current = true;
  };
  useLayoutEffect(() => {
    if (shown === inView.current && !part) return;
    toLight.current = part;
    scrollTo(shown, part);
    // Shown, it's the section's own again.
    if (part) onShownChange(shown);
  }, [shown, part, onShownChange]);
  const ids = sections.map((s) => s.id).join("\n");
  useLayoutEffect(() => {
    const view = page.current;
    if (!view) return;
    const keep = new ResizeObserver(() => keeping.current && scrolledTo.current && scrollTo(scrolledTo.current.id, scrolledTo.current.part));
    for (const el of view.querySelectorAll("[data-section]")) keep.observe(el);
    return () => keep.disconnect();
  }, [ids]);
  const listed = sections.filter((s) => !s.unlisted);
  // The one chosen as it's scrolled: the one across the line (sectionAcross).
  const onScroll = () => {
    const view = page.current;
    if (!view) return;
    const to = scrolledTo.current;
    const pinned = to && sectionAt(view, to.id);
    if (to && pinned) {
      // Moved down the page with nothing done in it: what's over it grew as it loaded (and the browser, keeping its place,
      // scrolled): put back, still chosen.
      if (keeping.current && Math.abs(topOf(view, pinned) + view.scrollTop - to.at) >= 1) return scrollTo(to.id, to.part);
      if (Math.abs(topOf(view, pinned) - to.top) < 1) return;
    }
    scrolledTo.current = null;
    const current = sectionAcross(view, listed);
    if (!current || current === inView.current) return;
    inView.current = current;
    onShownChange(current);
  };
  const stopKeeping = () => (keeping.current = false);
  const choose = (id: Id) => {
    scrollTo(id);
    onShownChange(id);
  };
  return (
    <>
      <SettingsNav sections={listed} shown={shown} unsaved={unsaved} onChoose={choose} />
      <div className="page-main" onPointerDown={stopKeeping} onKeyDown={stopKeeping} onWheel={stopKeeping}>
        <div className="titlebar" />
        <Find id={findId} region="main" />
        <div className="settings-page" ref={page} onScroll={onScroll}>
          {sections.map((s) => <SectionView key={s.id} section={s} state={s.id === shown ? "active" : "inactive"} />)}
        </div>
      </div>
    </>
  );
}
