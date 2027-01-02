import { useLayoutEffect, useRef, useState, type RefObject, type UIEvent, type WheelEvent } from "react";
import { flushSync } from "react-dom";

/** How long its thumb stays once the tabs are scrolled while not pointed at, before it fades (slowly: styles, .tab-thumb). */
const LINGER_MS = 800;

/** How long a thumb fades out for once it's hidden (.tab-thumb's transition). */
const FADE_MS = 800;

/** Each thumb's time it can be seen till: shown, for as long as it is; hidden, as it fades out. */
const seenUntil = new WeakMap<HTMLElement, number>();

/**
 * The thumb of a list of tabs (its parent's .tab-thumb) placed for the list as it is now: its place and length, none while the
 * tabs fit. Written as the tabs are drawn, scrolled or resized, in that frame, never the one after: a tab opened or closed (and
 * the list scrolled to the one shown) moves it with them. Only while it can be seen (or `now`, as it's about to be): reading
 * where the tabs are lays the page out first, wherever it's just changed, and a window resized beside a chat of 500 messages
 * did so each frame for each bar of tabs.
 */
function placeThumb(list: HTMLElement, now = false): void {
  const bar = list.parentElement?.querySelector<HTMLElement>(":scope > .tab-thumb");
  if (!bar || (!now && (seenUntil.get(bar) ?? 0) < performance.now())) return;
  const { offsetLeft, scrollLeft, scrollWidth, clientWidth } = list;
  bar.hidden = scrollWidth <= clientWidth;
  bar.style.left = `${offsetLeft + (scrollLeft / scrollWidth) * clientWidth}px`;
  bar.style.width = `${(clientWidth / scrollWidth) * clientWidth}px`;
}

/**
 * A bar's tabs' scrollbar, as VS Code's: the list's own hidden (it scrolls sideways, a wheel turned up or down too), a thin
 * thumb floating over the bar's bottom edge in its place, taking no room, fading in as the tabs are pointed at or scrolled,
 * and out as soon as the pointer leaves them (scrolled unpointed, a moment after); none while they fit. `list`, the tabs' list; its parent, positioned, holds the thumb.
 */
export function useTabScrollbar(list: RefObject<HTMLElement | null>) {
  const [shown, setShown] = useState(false);
  const over = useRef(false);
  const fading = useRef(0);
  const thumb = useRef<HTMLSpanElement>(null);
  // Hidden, it can still be seen as it fades out.
  const hide = () => {
    if (thumb.current) seenUntil.set(thumb.current, performance.now() + FADE_MS);
    setShown(false);
  };
  // As the tabs are drawn (each time: one opened or closed), and as their list's resized.
  useLayoutEffect(() => {
    if (list.current) placeThumb(list.current);
  });
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const observer = new ResizeObserver(() => placeThumb(el));
    observer.observe(el);
    return () => observer.disconnect();
  }, [list]);
  const show = () => {
    window.clearTimeout(fading.current);
    if (thumb.current) seenUntil.set(thumb.current, Infinity);
    if (list.current) placeThumb(list.current, true);
    flushSync(() => setShown(true));
    if (!over.current) fading.current = window.setTimeout(hide, LINGER_MS);
  };
  const events = {
    // It shows for the user's wheel, not for a scroll alone: the app's (the tab shown kept in sight), or the browser's, with
    // less to scroll (the bar wider, a tab's name shorter).
    onScroll: (e: UIEvent<HTMLElement>) => placeThumb(e.currentTarget),
    onPointerEnter: () => {
      over.current = true;
      show();
    },
    // Left, it starts fading at once.
    onPointerLeave: () => {
      over.current = false;
      window.clearTimeout(fading.current);
      hide();
    },
    onWheel: (e: WheelEvent<HTMLElement>) => {
      show();
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
    },
  };
  const bar = <span ref={thumb} className="tab-thumb" data-shown={shown || undefined} aria-hidden />;
  return { events, bar };
}

/** Room kept in sight round the tab shown (CSS pixels): a generous bit of what's before it, a bit of what's after (the next tab's start). */
const BEFORE = 64;
const AFTER = 32;
/** What an edge with more past it fades (panels.css): the tab's end, its × there, stays clear of it. */
const FADE = 24;

/** Where its list's to scroll to for the tab shown to be whole in sight, with room round it: no further than it must, the room before it first, but never at the cost of its end. */
function revealed(el: HTMLElement): number | null {
  const tab = el.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
  const whole = tab?.closest<HTMLElement>(".main-tab-item, .side-tab") ?? tab;
  if (!whole) return null;
  const [list, at] = [el.getBoundingClientRect(), whole.getBoundingClientRect()];
  const [left, right] = [at.left - list.left + el.scrollLeft, at.right - list.left + el.scrollLeft];
  const after = Math.max(el.scrollLeft, right + AFTER - el.clientWidth);
  return Math.max(0, Math.min(Math.max(Math.min(after, left - BEFORE), Math.min(right + FADE - el.clientWidth, left)), el.scrollWidth - el.clientWidth));
}

/**
 * The tab shown kept in sight in its list, whole (its × and its lines too), a generous bit of what's before it and a bit of
 * what's after in sight with it, at once: as it's picked, and as the list narrows (the column beside the chat opening as a
 * tab's clicked) or widens. Only its list scrolls (scrollIntoView would scroll the panes round it too). `shown`, the shown
 * tab's value.
 */
export function useShownTabInView(list: RefObject<HTMLElement | null>, shown: string | null) {
  // Before it's drawn: the tab picked is in view from the first frame it shows in.
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const reveal = () => {
      const to = revealed(el);
      if (to === null || Math.abs(to - el.scrollLeft) <= 0.5) return;
      el.scrollTo({ left: to, behavior: "instant" });
      // Its thumb with it, in this frame (its scroll event comes in the next).
      placeThumb(el);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(el);
    // Counts can widen this tab or one before it without resizing the list.
    for (const item of el.querySelectorAll(".main-tab-item")) observer.observe(item);
    return () => observer.disconnect();
  }, [list, shown]);
}
