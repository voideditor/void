import { useSyncExternalStore } from "react";
import { light } from "./ui/light";

/**
 * How long a moved row's watched for its new place (the change made at once, then as it's saved), and how long it flashes:
 * slowly, its blue held a moment, then fading over the rest.
 */
const WATCH = 2000;
const FLASH = 3200;

/**
 * Where a task's row is in its board's list (not on the screen: scrolling doesn't move it), and that board; null while it
 * isn't drawn, or its board's out of sight (kept, hidden, while another page shows: its rows have no place then).
 */
function placeOf(key: string): { el: HTMLElement; board: HTMLElement; top: number } | null {
  const el = document.querySelector<HTMLElement>(`.task-row[data-key="${CSS.escape(key)}"]`);
  const board = el?.closest<HTMLElement>(".kanban-scroll");
  if (!el || !board || el.getClientRects().length === 0) return null;
  return { el, board, top: el.getBoundingClientRect().top - board.getBoundingClientRect().top + board.scrollTop };
}

/** Whether a board's in sight now. */
const boardShown = () => [...document.querySelectorAll(".kanban-scroll")].some((b) => b.getClientRects().length > 0);

/** It there now: the view scrolled to it at once if it's out of it, and a film of --flash over it that fades away. */
function flash(el: HTMLElement) {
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
 * Starting a saved, unranked task can change its position. Call before starting it and flash the row only if it moves
 * on the same visible board. Returning to the board from a task page should never trigger a flash.
 */
export function watchMove(key: string): void {
  let last = placeOf(key);
  const until = performance.now() + WATCH;
  const look = () => {
    const now = placeOf(key);
    if (now && last && now.board === last.board && now.top !== last.top) flash(now.el);
    // Keep the last position across a missed frame while the board remains visible.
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

/** The task to reveal after View on board, until its row is shown. */
let revealing: string | null = null;
const listeners = new Set<() => void>();
const told = () => {
  for (const changed of listeners) changed();
};

/**
 * Its board opened (`open`) to show the task `key`'s row: the board opens its group if it's folded and lets it through its
 * filter (useRevealing). Highlight the visible row with the same two flashes as a link into Settings.
 */
export function revealOnBoard(key: string, open: () => void): void {
  revealing = key;
  told();
  open();
  const until = performance.now() + WATCH;
  const look = () => {
    if (revealing !== key) return;
    const row = placeOf(key);
    if (!row && performance.now() < until) return void requestAnimationFrame(look);
    if (row) {
      light(row.el);
      row.el.scrollIntoView({ block: "nearest", behavior: "instant" });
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
