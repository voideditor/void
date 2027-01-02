import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * The room over a project's page's cube (docs/design.md, A project's page; `--home-over`, which styles.css's .kanban-home keeps
 * over it): the cube, its question and the box under them in the middle of the page under its title bar, as much room over the
 * cube as under the box's pickers, for the box as the page first showed it (`key`, whose page). So as its draft grows, the box
 * grows down into the room under it, nothing over it moving; once that's gone, it pushes the cube up under the title bar, its
 * own controls never out of the window (styles.css); and a folder set up, the box takes its notice's place, nothing moving. Set
 * again as the page or its welcome changes size, before it's painted (a ResizeObserver's callback comes before the paint).
 */
export function useHomeRoom(page: RefObject<HTMLElement | null>, on: boolean, key: string): void {
  const first = useRef<{ key: string; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = page.current;
    const home = el?.querySelector<HTMLElement>(".kanban-home");
    const held = el?.querySelector<HTMLElement>(":scope > .new-chat");
    if (!on || !el || !home || !held) return;
    const welcome = home.querySelector<HTMLElement>(".kanban-welcome");
    if (first.current?.key !== key) first.current = { key, height: held.offsetHeight };
    const rest = first.current.height;
    // The room the box keeps under its pickers (.new-chat's) is part of the room under them.
    const kept = parseFloat(getComputedStyle(held).paddingBottom);
    const place = () => {
      const area = el.getBoundingClientRect().bottom - home.getBoundingClientRect().top;
      const over = Math.max(0, Math.round((area - (welcome?.offsetHeight ?? 0) - rest + kept) / 2));
      el.style.setProperty("--home-over", `${over}px`);
    };
    place();
    const watch = new ResizeObserver(place);
    for (const part of [el, welcome]) if (part) watch.observe(part);
    return () => {
      watch.disconnect();
      el.style.removeProperty("--home-over");
    };
  }, [page, on, key]);
}
