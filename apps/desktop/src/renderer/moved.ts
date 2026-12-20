import { useSyncExternalStore } from "react";

/**
 * How long a moved row's watched for its new place (the change made at once, then as it's saved), and how long it flashes:
 * slowly, its blue held a moment, then fading over the rest.
 */
const WATCH = 2000;
const FLASH = 3200;

/**
 * Where a task's row is in its board's list (not on the screen: scrolling doesn't move it), its group, and that board; null
 * while it isn't drawn, or its board's out of sight (kept, hidden, while another page shows: its rows have no place then).
 */
function placeOf(key: string): { el: HTMLElement; board: HTMLElement; top: number; group: string | null } | null {
  const el = document.querySelector<HTMLElement>(`.task-row[data-key="${CSS.escape(key)}"]`);
  const board = el?.closest<HTMLElement>(".kanban-scroll");
  if (!el || !board || el.getClientRects().length === 0) return null;
  const group = el.closest<HTMLElement>("[data-group]")?.dataset.group ?? null;
  return { el, board, top: el.getBoundingClientRect().top - board.getBoundingClientRect().top + board.scrollTop, group };
}

/** Whether a board's in sight now. */
const boardShown = () => [...document.querySelectorAll(".kanban-scroll")].some((b) => b.getClientRects().length > 0);

/** When each row last flashed: one seen to move twice at once (two moves' watches, or a frame after) flashes once. */
const flashedAt = new WeakMap<HTMLElement, number>();

/** It there now: the view scrolled to it at once if it's out of it, and a film of --flash over it that fades away. */
function flash(el: HTMLElement) {
  const now = performance.now();
  if (now - (flashedAt.get(el) ?? -Infinity) < 300) return;
  flashedAt.set(el, now);
  el.scrollIntoView({ block: "nearest", behavior: "instant" });
  const color = getComputedStyle(el).getPropertyValue("--flash").trim();
  el.animate(
    [
      { backgroundColor: color, offset: 0 },
      { backgroundColor: color, offset: 0.2 },
      { backgroundColor: "transparent", offset: 1 },
    ],
    { duration: FLASH, easing: "ease-out", pseudoElement: "::before" },
  );
}

/**
 * A task moved by what was picked in its menu (its status, priority or schedule; docs/design.md, Moved rows): call before
 * the change. Each time its row's seen to move, for a little while after (drawn before and now, on the same board, in sight,
 * somewhere else, or in another group though as far down: Done's only row moved to the top of In progress, Done's heading
 * gone and In progress's in its place; the user's call, Dec 19, "when moving something from done to inprogress why doesnt it
 * show blue fade"), it flashes there (and the view goes to it); one that stays put doesn't, nor one only drawn now: a board
 * come back to (Back from its page), its row there as it was, isn't a move (the user's call, Dec 17: "when i click back
 * button the row acts like it was moved").
 */
export function watchMove(key: string): void {
  let last = placeOf(key);
  const until = performance.now() + WATCH;
  const look = () => {
    const now = placeOf(key);
    if (now && last && now.board === last.board && (now.top !== last.top || now.group !== last.group)) flash(now.el);
    // Kept through a frame it isn't drawn in (a group it's moving to); forgotten once its board's out of sight.
    if (now) last = now;
    else if (!boardShown()) last = null;
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/**
 * A row (`selector`) as it's drawn and in sight, a list's other than a board's (a run's in a column's Background tasks, its
 * Session crumb clicked atop its Transcript: the user's call, Dec 18): scrolled to and flashing, as a moved row does.
 */
export function revealRow(selector: string): void {
  const until = performance.now() + WATCH;
  const look = () => {
    const el = [...document.querySelectorAll<HTMLElement>(selector)].find((row) => row.getClientRects().length > 0);
    if (el) return flash(el);
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** The task whose row its board's to show as it opens (Edit in project board, the sidebar's), till it's shown. */
let revealing: string | null = null;
const listeners = new Set<() => void>();
const told = () => {
  for (const changed of listeners) changed();
};

/**
 * Its board opened (`open`) to show the task `key`'s row: the board opens its group if it's folded and lets it through its
 * filter (useRevealing); once it's drawn, it's scrolled to and flashes, as a moved row does.
 */
export function revealOnBoard(key: string, open: () => void): void {
  revealing = key;
  told();
  open();
  const until = performance.now() + WATCH;
  const look = () => {
    const el = document.querySelector<HTMLElement>(`.kanban .task-row[data-key="${CSS.escape(key)}"]`);
    if (el) flash(el);
    if (!el && performance.now() < until) return void requestAnimationFrame(look);
    if (revealing === key) revealing = null;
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
