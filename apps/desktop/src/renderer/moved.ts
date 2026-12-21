import { useSyncExternalStore } from "react";
import { light } from "./ui/light";

/**
 * How long a moved row's watched for its new place (the change made at once, then as it's saved), and how long it flashes:
 * slowly, its blue held a moment, then fading over the rest.
 */
const WATCH = 2000;
const FLASH = 3200;

/**
 * A task's row as it's drawn on a board in sight, and the group it's in; null while it isn't (its board kept, hidden, while
 * another page shows).
 */
function rowOf(key: string): { el: HTMLElement; group: string | null } | null {
  const matches = document.querySelectorAll<HTMLElement>(`.kanban-scroll .task-row[data-key="${CSS.escape(key)}"]`);
  const el = [...matches].find((row) => row.getClientRects().length > 0);
  if (!el) return null;
  return { el, group: el.closest<HTMLElement>("[data-group]")?.dataset.group ?? null };
}

/** When each row last flashed: one seen to move twice at once (two changes' watches) flashes once. */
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
    if (now && now.group !== from.group) return flash(now.el);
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

/** The task selected with View on board, until its row is visible. */
let revealing: string | null = null;
const listeners = new Set<() => void>();
const told = () => {
  for (const changed of listeners) changed();
};

/**
 * Its board opened (`open`) to show the task `key`'s row: the board opens its group if it's folded and lets it through its
 * filter (useRevealing). Highlight the visible row with the same two outline flashes as a link into Settings.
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
