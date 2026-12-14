import { useLayoutEffect, useRef, useState, type RefObject, type WheelEvent } from "react";

/** How long its thumb stays once the tabs are scrolled while not pointed at, before it fades (slowly: styles, .tab-thumb). */
const LINGER_MS = 800;

/**
 * A bar's tabs' scrollbar, as VS Code's: the list's own hidden (it scrolls sideways, a wheel turned up or down too), a thin
 * thumb floating over the bar's bottom edge in its place, taking no room, fading in as the tabs are pointed at or scrolled,
 * and out as soon as the pointer leaves them (scrolled unpointed, a moment after); none while they fit. `list`, the tabs' list; its parent, positioned, holds the thumb.
 */
export function useTabScrollbar(list: RefObject<HTMLElement | null>) {
  const [thumb, setThumb] = useState<{ left: number; width: number; shown: boolean } | null>(null);
  const over = useRef(false);
  const fading = useRef(0);
  const show = () => {
    const el = list.current;
    if (!el) return;
    window.clearTimeout(fading.current);
    const { offsetLeft, scrollLeft, scrollWidth, clientWidth } = el;
    if (scrollWidth <= clientWidth) return setThumb(null);
    setThumb({ left: offsetLeft + (scrollLeft / scrollWidth) * clientWidth, width: (clientWidth / scrollWidth) * clientWidth, shown: true });
    if (!over.current) fading.current = window.setTimeout(() => setThumb((was) => was && { ...was, shown: false }), LINGER_MS);
  };
  const events = {
    onScroll: show,
    onPointerEnter: () => {
      over.current = true;
      show();
    },
    // Left, it starts fading at once.
    onPointerLeave: () => {
      over.current = false;
      window.clearTimeout(fading.current);
      setThumb((was) => was && { ...was, shown: false });
    },
    onWheel: (e: WheelEvent<HTMLElement>) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
    },
  };
  const bar = thumb && <span className="tab-thumb" data-shown={thumb.shown || undefined} style={{ left: thumb.left, width: thumb.width }} aria-hidden />;
  return { events, bar };
}

/**
 * The tab shown kept in sight in its list, scrolled just into view at once: as it's picked, and as the list narrows (the
 * column beside the chat opening as a tab's clicked) or widens. `shown`, the shown tab's value.
 */
export function useShownTabInView(list: RefObject<HTMLElement | null>, shown: string | null) {
  // Before it's drawn: the tab picked is in view from the first frame it shows in.
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const reveal = () => el.querySelector<HTMLElement>('[role="tab"][data-state="active"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    return () => observer.disconnect();
  }, [list, shown]);
}
