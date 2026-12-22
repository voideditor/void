import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef } from "react";
import { useStickToBottom, type StickToBottomInstance } from "use-stick-to-bottom";
import { useShown } from "./kept";
import { scrolledQuietly, scrollQuietly, stopsWith } from "./scroll";

/** Only an idle chat left at its end tracks that end through layout changes. A live reply can grow within one row. */
export interface ChatPosition { top: number; rows?: number | undefined; line?: NewLinePlace | undefined }
export const InitialChatTop = createContext<ChatPosition | undefined>(undefined);

interface NewLinePlace { top: number; height: number }
/** Where a chat's New line is in its messages, if it has one (newMark.tsx). */
export function newLinePlace(scroll: HTMLElement): NewLinePlace | undefined {
  const line = scroll.querySelector<HTMLElement>(".divider.new");
  if (!line) return undefined;
  const at = line.getBoundingClientRect();
  return { top: at.top - scroll.getBoundingClientRect().top + scroll.scrollTop, height: at.height };
}

export function readingTop(scroll: HTMLElement, saved?: ChatPosition): number | undefined {
  if (!saved || (saved.rows !== undefined && saved.rows === scroll.querySelector(".messages-inner")?.childElementCount)) return undefined;
  // The New line set or gone while it was away (as it's put away, newMark.tsx), over what was in sight or above it: what was
  // in sight kept there, the line's height on.
  const view = saved.top + scroll.clientHeight;
  const now = newLinePlace(scroll);
  const shift = (line: NewLinePlace | undefined) => (line && line.top < view ? line.height : 0);
  return saved.top + shift(now) - shift(saved.line);
}

/**
 * The chat's scrolling box's way to stop keeping it at its bottom (the library's), for a message gone to in it (scroll.ts
 * stopFollowing); again once it's `hidden` no more, as a view's box is only there once it's first shown.
 */
function useStops({ scrollRef, state, stopScroll, scrollToBottom }: StickToBottomInstance, hidden: boolean) {
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || hidden) return;
    stopsWith(scroll, stopScroll);
    // Check before the disclosure grows. Afterwards the new gap looks just like a user scrolling up.
    const toggle = (event: MouseEvent) => {
      if (!clickedDisclosure(event)) return;
      if (state.targetScrollTop - scroll.scrollTop > 1) stopScroll();
      else if (!state.isAtBottom) void scrollToBottom("instant");
    };
    scroll.addEventListener("click", toggle, true);
    return () => scroll.removeEventListener("click", toggle, true);
  }, [scrollRef, hidden, state, stopScroll, scrollToBottom]);
}

/**
 * A chat's scrolling: at its bottom as it grows, unless the user scrolls up; there before it's first drawn, once `ready`. The
 * library's first scroll, and its keeping up as the chat grows, come a frame late and wait while a mouse button is down (as it
 * is while a tab is pressed): this keeps up in the frame the chat changes, before the library's observer (made after this one)
 * looks. What the user opens or closes stays where it is: the chat keeps to its bottom only if it was there. While `hidden`,
 * neither looks: shown again, it's where it was, or at its bottom. `fromTop`: one read from its start (a review's: the user's
 * call, Dec 18, "dont make it scroll you down to the verdict, start at the top"), at its top first, not following its bottom.
 */
export function useChatScroll(ready: boolean, fromTop = false) {
  // A detached tab measures zero high. Observing that shrink would put it back into follow mode.
  const hidden = !useShown();
  const savedTop = useContext(InitialChatTop);
  const initial = useRef(savedTop);
  const stick = useStickToBottom({ initial: "instant", resize: "instant" });
  const { scrollRef, contentRef: stickTo, state, stopScroll, scrollToBottom } = stick;
  useStops(stick, hidden);
  const opened = useRef(false);
  const follow = useRef<ResizeObserver | null>(null);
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
      // At its bottom, or past where the library keeps it (a pixel short of the end), which it would scroll back to.
      if (state.isAtBottom || scroll.scrollTop > state.targetScrollTop) scrollQuietly(scroll, state);
    });
    const shown = hiddenNow.current ? null : content.current;
    follow.current.disconnect();
    if (shown) follow.current.observe(shown);
    stickTo(shown);
  }, [scrollRef, state, stickTo]);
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
    // ChatPlace has restored the offset. Don't let a reply that grew out of sight pull the reader past it.
    if (!hidden && opened.current && !fromTop && scrollRef.current) {
      const top = readingTop(scrollRef.current, savedTop);
      if (top !== undefined && top < state.targetScrollTop) return stopScroll();
      // Restore before paint, even when the new bottom is above the old one (a taller window or a shorter reply).
      scrollQuietly(scrollRef.current, state);
      void scrollToBottom("instant");
    }
  }, [hidden, follows, scrollRef, savedTop, fromTop, state, stopScroll, scrollToBottom]);
  // Its own box, which the library doesn't follow: made shorter or taller (the window, the input box), at its bottom, it stays there.
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || hidden) return;
    const resized = new ResizeObserver(() => {
      if (state.isAtBottom && !selecting(scroll)) scrollQuietly(scroll, state);
    });
    resized.observe(scroll);
    return () => resized.disconnect();
  }, [scrollRef, hidden, state]);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!ready || hidden || opened.current || !scroll) return;
    opened.current = true;
    const top = fromTop ? 0 : readingTop(scroll, initial.current);
    if (top !== undefined && (fromTop || top < state.targetScrollTop)) {
      stopScroll();
      scrollQuietly(scroll, top);
    } else scrollQuietly(scroll, state);
  }, [ready, scrollRef, state, hidden, fromTop, stopScroll]);
  return { scrollRef, contentRef, scrollToBottom };
}

/** Chromium also clicks after dragging across a button's text. Keep the selection, not a toggle or an answer. */
function clickedDisclosure(event: MouseEvent) {
  if (!(event.target instanceof Element)) return false;
  const selection = event.detail ? getSelection() : null;
  if (selection && !selection.isCollapsed && event.target.closest("button, label, a")?.contains(selection.anchorNode)) {
    event.preventDefault();
    event.stopPropagation();
    return false;
  }
  return !!event.target.closest("[aria-expanded]:not([aria-haspopup])");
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
