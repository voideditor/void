import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import { useShown } from "./kept";
import { scrolledQuietly, scrollQuietly, stopsWith } from "./scroll";

/** A chat drawn again after leaving the cache starts where it was read, unless it was following the bottom. */
export const InitialChatTop = createContext<number | undefined>(undefined);

/**
 * The chat's scrolling box's way to stop keeping it at its bottom (the library's), for a message gone to in it (scroll.ts
 * stopFollowing); again once it's `hidden` no more, as a view's box is only there once it's first shown.
 */
function useStops(scrollRef: { current: HTMLElement | null }, stop: () => void, hidden: boolean) {
  useEffect(() => {
    if (scrollRef.current) stopsWith(scrollRef.current, stop);
  }, [scrollRef, stop, hidden]);
}

/**
 * A chat's scrolling: at its bottom as it grows, unless the user scrolls up; there before it's first drawn, once `ready`. The
 * library's first scroll, and its keeping up as the chat grows, come a frame late and wait while a mouse button is down (as it
 * is while a tab is pressed): this keeps up in the frame the chat changes, before the library's observer (made after this one)
 * looks. What the user opens or closes stays where it is: the chat keeps to its bottom only if it was there. While `hidden`,
 * neither looks: shown again, it's where it was, or at its bottom. `fromTop`: one read from its start (a review's: the user's
 * call, Dec 18, "dont make it scroll you down to the verdict, start at the top"), at its top first, not following its bottom.
 */
export function useChatScroll(ready: boolean, modeHidden = false, fromTop = false) {
  // A detached tab measures zero high. Observing that shrink would put it back into follow mode.
  const hidden = !useShown() || modeHidden;
  const savedTop = useContext(InitialChatTop);
  // Only the mode on screen when the tab reopens should use its saved position.
  const initialTop = useRef(modeHidden ? undefined : (savedTop ?? (fromTop ? 0 : undefined)));
  const { scrollRef, contentRef: stickTo, state, stopScroll, scrollToBottom } = useStickToBottom({ initial: "instant", resize: "instant" });
  useStops(scrollRef, stopScroll, hidden);
  const opened = useRef(false);
  /** The user opened or closed something in the chat, this frame or the last. */
  const toggled = useRef(false);
  const follow = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    const scroll = scrollRef.current;
    const toggle = (event: MouseEvent) => {
      // What opens and closes in the chat, not a menu's button.
      if (!(event.target instanceof Element) || !event.target.closest("[aria-expanded]:not([aria-haspopup])")) return;
      // Expanding a long user bubble still follows the bottom, including a queued interruption.
      if (event.target.closest(".message > .message-more")) return;
      toggled.current = true;
      requestAnimationFrame(() => requestAnimationFrame(() => (toggled.current = false)));
    };
    scroll?.addEventListener("click", toggle);
    return () => scroll?.removeEventListener("click", toggle);
  }, [scrollRef, hidden]); // `hidden`: a view's box is only there once it's first shown.
  const content = useRef<HTMLElement | null>(null);
  const hiddenNow = useRef(hidden);
  // Scrolled up from its bottom by the user in a way the library hears of only a moment later (its scrollbar dragged, a key;
  // not the wheel): no longer at its bottom from then on, before the messages that brings in sight are laid out (a long chat's
  // are only near where it's scrolled: styles.css), which it would take for the chat growing at its bottom and follow back
  // down. Up, not down (where the library, and what grows above, take it), and not the app's own (a kept chat put back where
  // it was: the library takes it to its bottom, as ever).
  useEffect(() => {
    const scroll = scrollRef.current;
    let last = scroll?.scrollTop ?? 0;
    const away = () => {
      if (!scroll) return;
      const up = scroll.scrollTop < last;
      last = scroll.scrollTop;
      if (up && !hiddenNow.current && state.isAtBottom && !state.isNearBottom && !scrolledQuietly(scroll)) stopScroll();
    };
    scroll?.addEventListener("scroll", away, { passive: true });
    return () => scroll?.removeEventListener("scroll", away);
  }, [scrollRef, hidden, state, stopScroll]);
  const follows = useCallback(() => {
    follow.current ??= new ResizeObserver(() => {
      const scroll = scrollRef.current;
      if (!scroll || selecting(scroll)) return;
      if (toggled.current && state.targetScrollTop - scroll.scrollTop > 1) return stopScroll();
      if (toggled.current && !state.isAtBottom) void scrollToBottom("instant");
      // At its bottom, or past where the library keeps it (a pixel short of the end), which it would scroll back to.
      if (state.isAtBottom || scroll.scrollTop > state.targetScrollTop) scrollQuietly(scroll, state.calculatedTargetScrollTop);
    });
    const shown = hiddenNow.current ? null : content.current;
    follow.current.disconnect();
    if (shown) follow.current.observe(shown);
    stickTo(shown);
  }, [scrollRef, state, stopScroll, scrollToBottom, stickTo]);
  const contentRef = useCallback(
    (element: HTMLElement | null) => {
      content.current = element;
      follows();
    },
    [follows],
  );
  useLayoutEffect(() => {
    if (hiddenNow.current === hidden) return;
    hiddenNow.current = hidden;
    follows();
    // Shown again (a kept chat put back by ChatPlace) with no place kept for it (InitialChatTop): it follows its bottom, and
    // the library's told so, or it'd leave it short of it as its messages are laid out again (it heard of none of that).
    if (!hidden && opened.current && savedTop === undefined && !fromTop) void scrollToBottom("instant");
  }, [hidden, follows, savedTop, fromTop, scrollToBottom]);
  // Its own box, which the library doesn't follow: made shorter or taller (the window, the input box), at its bottom, it stays there.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || hidden) return;
    const resized = new ResizeObserver(() => {
      if (state.isAtBottom && !selecting(scroll)) scrollQuietly(scroll, state.calculatedTargetScrollTop);
    });
    resized.observe(scroll);
    return () => resized.disconnect();
  }, [scrollRef, hidden, state]);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!ready || hidden || opened.current || !scroll) return;
    opened.current = true;
    if (initialTop.current !== undefined) stopScroll();
    scrollQuietly(scroll, initialTop.current ?? state.calculatedTargetScrollTop);
  }, [ready, scrollRef, state, hidden, stopScroll]);
  return { scrollRef, contentRef, scrollToBottom };
}

/** A mouse button is down over a selection the chat moving would change (as the library sees it). */
let mouseDown = false;
document.addEventListener("mousedown", () => (mouseDown = true));
document.addEventListener("mouseup", () => (mouseDown = false));
document.addEventListener("click", () => (mouseDown = false));
function selecting(scroll: HTMLElement): boolean {
  const selection = mouseDown ? getSelection() : null;
  const within = selection?.rangeCount ? selection.getRangeAt(0).commonAncestorContainer : null;
  return !!within && (within.contains(scroll) || scroll.contains(within));
}
