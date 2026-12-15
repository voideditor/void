/** How long a moved row's watched for its new place (the change made at once, then as it's saved), and how long it flashes. */
const WATCH = 2000;
const FLASH = 1400;

/** Where a task's row is in its board's list (not on the screen: scrolling doesn't move it), or null while it isn't drawn. */
function placeOf(key: string): { el: HTMLElement; top: number } | null {
  const el = document.querySelector<HTMLElement>(`.task-row[data-key="${CSS.escape(key)}"]`);
  const scroller = el?.closest<HTMLElement>(".kanban-scroll");
  if (!el || !scroller) return null;
  return { el, top: el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop };
}

/** It there now: the view scrolled to it at once if it's out of it, and a film of --flash over it that fades away. */
function flash(el: HTMLElement) {
  el.scrollIntoView({ block: "nearest", behavior: "instant" });
  const color = getComputedStyle(el).getPropertyValue("--flash").trim();
  el.animate(
    [
      { backgroundColor: color, offset: 0 },
      { backgroundColor: color, offset: 0.15 },
      { backgroundColor: "transparent", offset: 1 },
    ],
    { duration: FLASH, easing: "ease-out", pseudoElement: "::before" },
  );
}

/**
 * A task moved by what was picked in its menu (its status, priority or schedule; docs/design.md, Moved rows): call before
 * the change. Each time its row's drawn somewhere else than it was, for a little while after, it flashes there (and the
 * view goes to it); one that stays put doesn't.
 */
export function watchMove(key: string): void {
  let last = placeOf(key)?.top ?? null;
  const until = performance.now() + WATCH;
  const look = () => {
    const now = placeOf(key);
    if (now && now.top !== last) flash(now.el);
    last = now?.top ?? last;
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
