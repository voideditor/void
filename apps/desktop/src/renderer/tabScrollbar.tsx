import { useRef, useState, type RefObject, type WheelEvent } from "react";

/** How long its thumb stays once the tabs aren't pointed at or scrolled, before it fades (slowly: styles, .tab-thumb). */
const LINGER_MS = 800;

/**
 * A bar's tabs' scrollbar, as VS Code's: the list's own hidden (it scrolls sideways, a wheel turned up or down too), a thin
 * thumb floating over the bar's bottom edge in its place, taking no room, fading in as the tabs are pointed at or scrolled
 * and out a moment after; none while they fit. `list`, the tabs' list; its parent, positioned, holds the thumb.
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
    onPointerLeave: () => {
      over.current = false;
      show();
    },
    onWheel: (e: WheelEvent<HTMLElement>) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
    },
  };
  const bar = thumb && <span className="tab-thumb" data-shown={thumb.shown || undefined} style={{ left: thumb.left, width: thumb.width }} aria-hidden />;
  return { events, bar };
}
