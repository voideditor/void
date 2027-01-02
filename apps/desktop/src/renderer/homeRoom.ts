import { useLayoutEffect, type RefObject } from "react";

/**
 * How tall the box would be with nothing in it (no words, no files) and its pickers on one line, whatever's in it now, as the
 * app opens with a draft too: as tall as it is, less what its grid's rows hold past one line's (styles.css, .composer-box: its
 * files' row, its words' lines past the first, and their buttons' row under them once they're stacked: boxStack.ts), and less
 * its pickers' lines past their first (a long worktree's name, a schedule, wrapping them: .new-chat .composer-footer). So every
 * project's page has its cube in the same place. A folder's notice in the box's place has neither: as tall as it is.
 */
function restingHeight(box: HTMLElement): number {
  const grid = box.querySelector<HTMLElement>(".composer-box");
  const words = grid?.querySelector<HTMLElement>(".composer-words .cm-content");
  if (!grid || !words) return box.offsetHeight;
  const rows = getComputedStyle(grid).gridTemplateRows.split(" ").reduce((sum, row) => sum + (parseFloat(row) || 0), 0);
  const text = getComputedStyle(words);
  const line = parseFloat(text.paddingTop) + parseFloat(text.paddingBottom) + parseFloat(text.lineHeight);
  const buttons = grid.querySelector<HTMLElement>(":scope > .composer-actions")?.offsetHeight ?? 0;
  const footer = box.querySelector<HTMLElement>(".composer-footer");
  const wrapped = footer ? footer.offsetHeight - Math.max(0, ...Array.from(footer.children, (part) => (part instanceof HTMLElement ? part.offsetHeight : 0))) : 0;
  return box.offsetHeight - rows + Math.max(line, buttons) - wrapped;
}

/**
 * The room over a project's page's cube (docs/design.md, A project's page; `--home-over`, which styles.css's .kanban-home keeps
 * over it): the cube, its question and the box under them in the middle of the page under its title bar, as much room over the
 * cube as under the box's pickers with nothing in the box, wherever the page's come to from and whatever's in its box then
 * (restingHeight). So as a draft grows, or one the page opens with, the box grows down into the room under it, nothing over it
 * moving; once that's gone, it pushes the cube up under the title bar, its own controls never out of the window (styles.css);
 * and a folder set up, the box takes its notice's place, nothing moving. Set again as the page, its welcome or the box changes
 * size, before it's painted (a ResizeObserver's callback comes before the paint); `key`: whose page it is.
 */
export function useHomeRoom(page: RefObject<HTMLElement | null>, on: boolean, key: string): void {
  useLayoutEffect(() => {
    const el = page.current;
    const home = el?.querySelector<HTMLElement>(".kanban-home");
    const box = el?.querySelector<HTMLElement>(":scope > .new-chat");
    if (!on || !el || !home || !box) return;
    const welcome = home.querySelector<HTMLElement>(".kanban-welcome");
    // The room the box keeps under its pickers (.new-chat's) is part of the room under them.
    const kept = parseFloat(getComputedStyle(box).paddingBottom);
    let rest = restingHeight(box);
    const place = () => {
      // The box, or the notice it took the place of (a folder set up since), as it last was.
      if (box.isConnected) rest = restingHeight(box);
      const area = el.getBoundingClientRect().bottom - home.getBoundingClientRect().top;
      const over = Math.max(0, Math.round((area - (welcome?.offsetHeight ?? 0) - rest + kept) / 2));
      el.style.setProperty("--home-over", `${over}px`);
    };
    place();
    const watch = new ResizeObserver(place);
    for (const part of [el, welcome, box]) if (part) watch.observe(part);
    return () => {
      watch.disconnect();
      el.style.removeProperty("--home-over");
    };
  }, [page, on, key]);
}
