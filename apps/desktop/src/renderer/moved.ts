import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { View } from "./shell";
import { scrollQuietly, stopFollowing } from "./scroll";

/**
 * Back to a board: the board where it was left scrolled (useBoardScroll), the page's row revealed there, scrolled to only if
 * it's out of sight (the user's call, Dec 22). A task's agent tabs lead back to the same row as its Main tab.
 */
export function returnToBoard(view: View, task: string | undefined, open: () => void) {
  returnedAt = performance.now();
  if (view.kind === "remote") return revealOnBoard(view.taskId, open);
  if (view.kind === "bot") return revealOnBoard(view.botId, open);
  return task ? revealOnBoard(task, open) : open();
}

/**
 * How long a moved row's watched for its new place (the change made at once, then as it's saved), and how long it's ringed:
 * slowly, its ring held a moment, then fading over the rest.
 */
const WATCH = 2000;
const FLASH = 3200;

/**
 * A task's row as it's drawn on a board in sight, and the group it's in; null while it isn't (its board kept, hidden, while
 * another page shows).
 */
function rowOf(key: string): { el: HTMLElement; group: string | null } | null {
  const matches = document.querySelectorAll<HTMLElement>(`.kanban-scroll :is(.task-row, .bot-row)[data-key="${CSS.escape(key)}"]`);
  const el = [...matches].find((row) => row.getClientRects().length > 0);
  if (!el) return null;
  return { el, group: el.closest<HTMLElement>("[data-group]")?.dataset.group ?? null };
}

/** When each row last flashed: one seen to move twice at once (two changes' watches) flashes once. */
const flashedAt = new WeakMap<HTMLElement, number>();

/**
 * It there now: the view scrolled to it at once if it's out of it, and a ring round it, 2 of --accent (white in the dark),
 * that fades slowly away, as what a link points at has (Lit, [data-linked]; the user's call, Dec 23: "universally remove the
 * blue fadeout thing it should just be a white ring type thing that slowly fades instead"): a row's or a message's inside its
 * ::before, where its --hover is, which its box would clip outside; a button's round it (`itself`, a bot's Onboard me). Its
 * fill, words and outline as they were. Null if it rang just now.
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
 * A task moved into another group by what was picked for it (its Status; Repeats' Never, its schedule ended: docs/design.md,
 * Moved rows): call before the change. Once its row's drawn in a group other than the one it was in (the change made at
 * once, then as it's saved), it flashes there, once, and the view goes to it; however far it went (Done's only row to the
 * top of In progress: the user's call, Dec 19, "when moving something from done to inprogress why doesnt it show blue
 * fade"). Nothing else flashes (the user's call, Dec 19: "if i change the priority and drag it it flashes blue ...
 * simplify/fix this logic dramatically"): not a row dragged (only ever along its own group), nor a priority picked (it never
 * moves a row: nothing's watched), nor a board come back to, its row only drawn now (Dec 17: "the row acts like it was
 * moved"), nor one not drawn on a board in sight as it changed.
 */
export function watchMove(key: string): void {
  const from = rowOf(key);
  if (!from) return;
  const until = performance.now() + WATCH;
  const look = () => {
    const now = rowOf(key);
    if (now && now.group !== from.group) return void flash(now.el);
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/**
 * A row (`selector`) as it's drawn and in sight, a list's other than a board's (a run's in a column's Background, Jump to
 * session clicked atop its Transcript: the user's call, Dec 18): scrolled to and flashing, as a moved row does.
 */
export function revealRow(selector: string): void {
  const until = performance.now() + WATCH;
  const look = () => {
    const el = [...document.querySelectorAll<HTMLElement>(selector)].find((row) => row.getClientRects().length > 0);
    if (el) return void flash(el);
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** How far under its chat's top a message gone to that's too tall for the middle is put, as far as a fade's clear of (styles.css). */
const CLEAR = 24;

/**
 * A chat's message ⌘K found (docs/design.md, Search chats), once its chat's shown and it's drawn (a long chat's far up are
 * drawn just after the rest): its chat no longer kept at its bottom, the message in the chat's middle (taller than half of it,
 * its top CLEAR under the chat's), at once, and a ring round it that fades slowly, as round a moved row: a user's, round its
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
 * filter (useRevealing). The visible row flashes as a moved row does (Moved rows), not ringed as a link into Settings is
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
    const lit = row && flash(row.el);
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
