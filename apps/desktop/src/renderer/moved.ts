import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { View } from "./shell";
import { scrollQuietly, stopFollowing } from "./scroll";

/**
 * Back to a board: the board where it was left scrolled (useBackScroll), the page's row revealed there, scrolled to only if
 * it's out of sight (the user's call, Dec 22). A task's agent tabs lead back to the same row as its Main tab.
 */
export function returnToBoard(view: View, task: string | undefined, open: () => void) {
  returnedAt = performance.now();
  if (view.kind === "remote") return revealOnBoard(view.taskId, open);
  if (view.kind === "bot") return revealOnBoard(view.botId, open);
  if (view.kind === "person") return revealOnBoard(view.personId, open);
  return task ? revealOnBoard(task, open) : open();
}

/** Back to the page a session was opened from, a person's or a bot's: its list as it was left (useBackScroll), the session's row flashing there. */
export function returnToList(session: string | undefined, open: () => void) {
  returnedAt = performance.now();
  open();
  if (session) revealRow(`:is(.person-page, .bot-page) .task-row[data-key="${CSS.escape(session)}"]`);
}

/** How long a row gone to is looked for, and how long it flashes: slowly, its blue held a moment, then fading over the rest. */
const WATCH = 2000;
const FLASH = 3200;

/** A person's, a bot's or a session's row, or, for a session not shown under whose it is, theirs: as it's drawn on a board in sight, null while it isn't. */
function rowOf(key: string): HTMLElement | null {
  const at = CSS.escape(key);
  const inSight = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].find((el) => el.getClientRects().length > 0);
  return inSight(`.kanban .list-item[data-key="${at}"]`) ?? inSight(`.kanban .list-item[data-holds="${at}"]`) ?? null;
}

/** When each row last flashed: one gone to twice at once flashes once. */
const flashedAt = new WeakMap<HTMLElement, number>();

/**
 * It there now: the view scrolled to it at once if it's out of it, and a film of --flash over it that fades away: a row's or
 * a message's on its ::before, behind its words, where its --hover is; a button with no fill of its own (a bot's Onboard me)
 * on `itself`. Null if it flashed just now.
 */
export function flash(el: HTMLElement, on: "::before" | "itself" = "::before"): Animation | null {
  const now = performance.now();
  if (now - (flashedAt.get(el) ?? -Infinity) < 300) return null;
  flashedAt.set(el, now);
  el.scrollIntoView({ block: "nearest", behavior: "instant" });
  const color = getComputedStyle(el).getPropertyValue("--flash").trim();
  return el.animate(
    [
      { backgroundColor: color, offset: 0 },
      { backgroundColor: color, offset: 0.2 },
      { backgroundColor: "transparent", offset: 1 },
    ],
    { duration: FLASH, easing: "ease-out", pseudoElement: on === "itself" ? null : on },
  );
}

/** `show` what `selector` names, as soon as it's drawn and in sight: what it's in may only be opening. */
export function whenDrawn(selector: string, show: (el: HTMLElement) => void): void {
  const until = performance.now() + WATCH;
  const look = () => {
    const el = [...document.querySelectorAll<HTMLElement>(selector)].find((e) => e.getClientRects().length > 0);
    if (el) return show(el);
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** A row (`selector`) of a list other than a board's (the Background tab's, come back to from its page): scrolled to and flashing, once it's drawn. */
export const revealRow = (selector: string): void => whenDrawn(selector, flash);

/** How far under its chat's top a message gone to that's too tall for the middle is put, as far as a fade's clear of (styles.css). */
const CLEAR = 24;

/**
 * A chat's message ⌘K found (docs/design.md, Search chats), once its chat's shown and it's drawn (a long chat's far up are
 * drawn just after the rest): its chat no longer kept at its bottom, the message in the chat's middle (taller than half of it,
 * its top CLEAR under the chat's), at once, and a film of --flash over it that fades, as over a moved row: a user's, over its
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

/** The row to reveal after Back or View on board, until it's shown. */
let revealing: string | null = null;
/** The last row revealed's flash, put out as the next is shown, so only one is ever lit. */
let revealed: Animation | null = null;
const listeners = new Set<() => void>();
const told = () => {
  for (const changed of listeners) changed();
};

/**
 * Its board opened (`open`) to show the task `key`'s row: the board opens its group if it's folded and lets it through its
 * filter (useRevealing). The visible row flashes blue (Rows gone to), not ringed as a link into Settings is
 * (the user's call, Dec 22: "for board we should do blue pang"), scrolled to only if it's out of sight (flash).
 */
export function revealOnBoard(key: string, open: () => void): void {
  revealing = key;
  told();
  open();
  const until = performance.now() + WATCH;
  const look = () => {
    if (revealing !== key) return;
    const row = rowOf(key);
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

/** The task a board's to show (revealOnBoard), till it's shown. */
export const useRevealing = (): string | null =>
  useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => void listeners.delete(changed);
    },
    () => revealing,
  );

/** Where each board and list of sessions was left scrolled, by its key (useBackScroll). */
const leftAt = new Map<string, number>();
/** When Back last went to one (returnToBoard, returnToList): the one drawn for it is put back where it was left. */
let returnedAt = -Infinity;
/** Whether what's being drawn is drawn for Back. */
export const goingBack = (): boolean => performance.now() - returnedAt < WATCH;

/**
 * The scroll of a board (`key`: its team's and scope's), or of a page's sessions (its page's), kept as it's scrolled. Drawn for
 * Back, it's put back where it was left before it shows. A board shown in another's place starts where that one was scrolled,
 * so that's where it's kept.
 */
export function useBackScroll(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (goingBack()) scrollQuietly(el, leftAt.get(key) ?? 0);
    returnedAt = -Infinity;
    leftAt.set(key, el.scrollTop);
  }, [key]);
  const onScroll = () => {
    if (ref.current) leftAt.set(key, ref.current.scrollTop);
  };
  return { ref, onScroll };
}
