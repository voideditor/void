import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { scrollQuietly, stopFollowing } from "./scroll";
import { lightTab } from "./ui/light";

/**
 * Back to a board: the board where it was left scrolled (useBoardScroll), the `row` of the page left revealed there (none, if it's
 * not on it), scrolled to only if it's out of sight (the user's call, Dec 22).
 */
export function returnToBoard(row: string | null, open: () => void) {
  returnedAt = performance.now();
  if (row) reveal({ key: row, asked: false }, open);
  else open();
}

/** How long a row gone to is looked for, and how long it's ringed: slowly, its ring held a moment, then fading over the rest. */
const WATCH = 2000;
const FLASH = 3200;

/** What `selector` names that's drawn and in sight, none while it isn't. */
const inSight = (selector: string): HTMLElement | null => [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length > 0) ?? null;

/** A session's row, or its bot's, or a PR bot's own (View on board, from its sidebar row), as it's drawn on a board in sight; null while it isn't. */
const rowOf = (key: string): HTMLElement | null => inSight(`.kanban :is(.task-row[data-key="${CSS.escape(key)}"], .bot-row[data-holds="${CSS.escape(key)}"], .review-row[data-key="${CSS.escape(key)}"])`);

/** When each row last flashed: one gone to twice at once flashes once. */
const flashedAt = new WeakMap<HTMLElement, number>();

/**
 * It there now: the view scrolled to it at once if it's out of it, and a ring round it, 2 of --accent (white in the dark),
 * that fades slowly away, as what a link points at has (Lit, [data-linked]; the user's call, Dec 23: "universally remove the
 * blue fadeout thing it should just be a white ring type thing that slowly fades instead"): a row's or a message's inside its
 * ::before, where its --hover is, which its box would clip outside; a button's round it (`itself`, Bots' +). Its fill, words
 * and outline as they were. Null if it rang just now.
 */
export function flash(el: HTMLElement, on: "::before" | "itself" = "::before"): Animation | null {
  const now = performance.now();
  if (now - (flashedAt.get(el) ?? -Infinity) < 300) return null;
  flashedAt.set(el, now);
  el.scrollIntoView({ block: "nearest", behavior: "instant" });
  const color = getComputedStyle(el).getPropertyValue("--accent").trim();
  const ring = (c: string) => `${on === "itself" ? "" : "inset "}0 0 0 2px ${c}`;
  return el.animate(
    [
      { boxShadow: ring(color), offset: 0 },
      { boxShadow: ring(color), offset: 0.2 },
      { boxShadow: ring("transparent"), offset: 1 },
    ],
    { duration: FLASH, easing: "ease-out", pseudoElement: on === "itself" ? null : on },
  );
}

/**
 * A session moved into another section by what was picked for it (Repeats' Never, its schedule ended: docs/design.md, Moved
 * rows): call before the change. Once its row's drawn in a section other than the one it was in (the change made at once, then
 * as it's saved), it flashes there, once, and the view goes to it. Nothing else flashes: not a row dragged, nor a board come
 * back to, its row only drawn now, nor one not drawn on a board in sight as it changed.
 */
export function watchMove(key: string): void {
  const sectionOf = (el: HTMLElement) => el.closest<HTMLElement>("[data-group]")?.dataset.group ?? null;
  const from = rowOf(key);
  if (!from) return;
  const was = sectionOf(from);
  const until = performance.now() + WATCH;
  const look = () => {
    const now = rowOf(key);
    if (now && sectionOf(now) !== was) return void flash(now);
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** `show` what `selector` names, as soon as it's drawn and in sight: what it's in may only be opening. */
export function whenDrawn(selector: string, show: (el: HTMLElement) => void): void {
  const until = performance.now() + WATCH;
  const look = () => {
    const el = inSight(selector);
    if (el) return show(el);
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** A tab lit where it is in its bar, scrolled to, in its own column (`column`, its key) alone: another chat's has a Files or a Background of the same key. */
export const lightSide = (column: string, key: string): void => whenDrawn(`[data-column="${CSS.escape(column)}"] .side-tab[data-key="${CSS.escape(key)}"]`, lightTab);

/** A row (`selector`) of the Background tab's list, come back to: scrolled to and flashing, once it's drawn. */
export const revealRow = (selector: string): void => whenDrawn(selector, flash);

/** How far under its chat's top a message gone to that's too tall for the middle is put, as far as a fade's clear of (styles.css). */
const CLEAR = 24;

/**
 * A chat's message ⌘K found (docs/design.md, Search chats), once its chat's shown and it's drawn (a long chat's far up are
 * drawn just after the rest): its chat no longer kept at its bottom, the message in the chat's middle (taller than half of it,
 * its top CLEAR under the chat's), at once, and a ring round it that fades slowly, as round a row gone to: a user's, round its
 * bubble.
 */
export function revealMessage(id: string): void {
  const until = performance.now() + WATCH;
  const look = () => {
    const el = [...document.querySelectorAll<HTMLElement>(`.messages-inner > [data-message="${CSS.escape(id)}"]:not(:empty)`)].find((m) => m.getClientRects().length > 0);
    const scroll = el?.closest<HTMLElement>(".messages");
    if (!el || !scroll) {
      if (performance.now() < until) requestAnimationFrame(look);
      return;
    }
    stopFollowing(scroll);
    const lit = el.matches(".reply") ? el : (el.querySelector<HTMLElement>(".message-row > .message") ?? el);
    const place = () => {
      const [view, at] = [scroll.getBoundingClientRect(), lit.getBoundingClientRect()];
      scrollQuietly(scroll, scroll.scrollTop + at.top - view.top - (at.height < view.height / 2 ? (view.height - at.height) / 2 : CLEAR));
    };
    place();
    holdIn(scroll, el.parentElement, place);
    flash(lit);
  };
  requestAnimationFrame(look);
}

/** How long a message gone to is kept where it was put, as what's round it's drawn. */
const HOLD = 1000;

/**
 * What's round a message gone to, far up a long chat, is laid out only once it's in sight (styles.css), as it's drawn after
 * it's scrolled to, which moves it: `place` it again as that's laid out, before it's drawn, so it never shows anywhere else.
 * Till the user scrolls, or HOLD's passed.
 */
function holdIn(scroll: HTMLElement, content: HTMLElement | null, place: () => void) {
  if (!content) return;
  const held = new ResizeObserver(place);
  const done = () => {
    held.disconnect();
    for (const type of ["wheel", "pointerdown", "keydown", "touchstart"]) scroll.removeEventListener(type, done);
  };
  held.observe(content);
  for (const type of ["wheel", "pointerdown", "keydown", "touchstart"]) scroll.addEventListener(type, done, { passive: true });
  setTimeout(done, HOLD);
}

/** The session whose row's to show on its board, till it does: gone to by View on board (`asked`), or the one Back comes from, which a filter of its board's may well hide by then. */
type Revealing = { key: string; asked: boolean };
let revealing: Revealing | null = null;
/** The last row revealed's flash, put out as the next is shown, so only one is ever lit. */
let revealed: Animation | null = null;
const listeners = new Set<() => void>();
const told = () => {
  for (const changed of listeners) changed();
};

/** View on board: its board opened (`open`) to show the session with `key`. */
export const revealOnBoard = (key: string, open: () => void): void => reveal({ key, asked: true }, open);

/**
 * Its board opened (`open`) to show a session's row: the board clears what's in its way (useRevealing). It flashes once it's drawn
 * (Rows gone to), scrolled to only if it's out of sight (flash).
 */
function reveal(what: Revealing, open: () => void): void {
  revealing = what;
  told();
  open();
  const until = performance.now() + WATCH;
  const look = () => {
    if (revealing !== what) return;
    const row = rowOf(what.key);
    if (!row && performance.now() < until) return void requestAnimationFrame(look);
    const lit = row && flash(row);
    if (lit) {
      revealed?.cancel();
      revealed = lit;
    }
    revealing = null;
    told();
  };
  requestAnimationFrame(look);
}

/** The session whose row a board's to show (reveal), till it's shown. */
export const useRevealing = (): Revealing | null =>
  useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => void listeners.delete(changed);
    },
    () => revealing,
  );

/** Where each board was left scrolled, by its key (useBoardScroll). */
const leftAt = new Map<string, number>();
/** When Back last went to a board (returnToBoard): the board drawn for it is put back where it was left. */
let returnedAt = -Infinity;

/**
 * A board's scroll (`key`: its team's and scope's), kept as it's scrolled. Drawn for Back, it's put back where it was left
 * before it shows. A board shown in another's place starts where that one was scrolled, so that's where it's kept.
 */
export function useBoardScroll(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (performance.now() - returnedAt < WATCH) scrollQuietly(el, leftAt.get(key) ?? 0);
    returnedAt = -Infinity;
    leftAt.set(key, el.scrollTop);
  }, [key]);
  const onScroll = () => {
    if (ref.current) leftAt.set(key, ref.current.scrollTop);
  };
  return { ref, onScroll };
}
