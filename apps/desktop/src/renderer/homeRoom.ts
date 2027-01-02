import { useLayoutEffect, type RefObject } from "react";

/**
 * How tall the box is with nothing in it (no words, no files), the box's and a folder's notice in its place (`set-up`): as last
 * seen so on that project's page, else on any's (the box is as tall on every one, as it's drawn), else as it is.
 */
const resting = new Map<string, number>();
const atRest = (box: HTMLElement) => box.classList.contains("set-up") || (!!box.querySelector(".composer-hint") && !box.querySelector(".composer-files"));

/**
 * The room over a project's page's cube (docs/design.md, A project's page; `--home-over`, which styles.css's .kanban-home keeps
 * over it): the cube, its question and the box under them in the middle of the page under its title bar, as much room over the
 * cube as under the box's pickers with nothing in the box, wherever the page's come to from and whatever's in its box then. So
 * as a draft grows, or one the page opens with, the box grows down into the room under it, nothing over it moving; once that's
 * gone, it pushes the cube up under the title bar, its own controls never out of the window (styles.css); and a folder set up,
 * the box takes its notice's place, nothing moving. Set again as the page, its welcome or the box at rest changes size, before
 * it's painted (a ResizeObserver's callback comes before the paint); `key`: whose page it is.
 */
export function useHomeRoom(page: RefObject<HTMLElement | null>, on: boolean, key: string): void {
  useLayoutEffect(() => {
    const el = page.current;
    const home = el?.querySelector<HTMLElement>(".kanban-home");
    const box = el?.querySelector<HTMLElement>(":scope > .new-chat");
    if (!on || !el || !home || !box) return;
    const welcome = home.querySelector<HTMLElement>(".kanban-welcome");
    const kind = box.classList.contains("set-up") ? "set-up" : "box";
    const own = `${key}:${kind}`;
    // The room the box keeps under its pickers (.new-chat's) is part of the room under them.
    const kept = parseFloat(getComputedStyle(box).paddingBottom);
    let rest = resting.get(own) ?? resting.get(kind) ?? box.offsetHeight;
    const place = () => {
      if (box.isConnected && atRest(box)) {
        rest = box.offsetHeight;
        resting.set(own, rest).set(kind, rest);
      }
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
