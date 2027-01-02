import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useStickToBottom, type StickToBottomInstance } from "use-stick-to-bottom";
import { useShown } from "./kept";
import { scrolledQuietly, scrollQuietly, stopsWith } from "./scroll";

/**
 * Where a chat was left (`end`: at its bottom). Only an idle chat left at its end tracks that end through layout changes. A
 * live reply can grow within one row. `at`: the message at the top of its view, and how far under that it began (over it: less
 * than 0). None: at its first.
 */
export interface ChatPosition { top: number; rows?: number | undefined; end?: boolean; at?: { id: string; down: number } | undefined }
export const InitialChatTop = createContext<ChatPosition | undefined>(undefined);

/** How far under the top of its view `el` is. */
const downOf = (scroll: HTMLElement, el: Element) => el.getBoundingClientRect().top - scroll.getBoundingClientRect().top;

/** The message at the top of a chat's view now (ChatPosition.at): the first not all over it, else its last. */
export function messageAt(scroll: HTMLElement): ChatPosition["at"] {
  const messages = [...scroll.querySelectorAll<HTMLElement>(".messages-inner > [data-message]")];
  const { top } = scroll.getBoundingClientRect();
  const el = messages.find((m) => m.getBoundingClientRect().bottom > top) ?? messages.at(-1);
  return el?.dataset["message"] === undefined ? undefined : { id: el.dataset["message"], down: downOf(scroll, el) };
}

export function readingTop(scroll: HTMLElement, saved?: ChatPosition): number | undefined {
  if (!saved || (saved.rows !== undefined && saved.rows === scroll.querySelector(".messages-inner")?.childElementCount)) return undefined;
  // By the message it was left at: drawn anew, those over it are as tall as one not laid out till they're near (farReplies.ts).
  const { at } = saved;
  const message = at && scroll.querySelector(`.messages-inner > [data-message="${CSS.escape(at.id)}"]`);
  const top = at && message ? scroll.scrollTop + downOf(scroll, message) - at.down : saved.top;
  // Left at its bottom, with a New line now (set as it was put away, newMark.tsx): back at its bottom still, but not past the
  // line, which stays in sight. Else where it was left.
  const line = saved.end ? scroll.querySelector<HTMLElement>(".divider.new") : null;
  if (!line) return top;
  return Math.max(top, Math.min(scroll.scrollHeight - scroll.clientHeight, scroll.scrollTop + downOf(scroll, line)));
}

/**
 * The chat's scrolling box's way to stop keeping it at its bottom (the library's), for a message gone to in it (scroll.ts
 * stopFollowing); again once it's `hidden` no more, as a view's box is only there once it's first shown. What the user opens or
 * closes in it (a tool's line, a run, a message, a long one's rest: whatever folds) stops it too, as scrolling up does, before
 * it opens: it grows down from where it is, the chat where it was, at its end too (the user's call, Jan 1: "when i expand a long
 * menu it brings me to bottom instead of keeping me where i was"). Back at its end, scrolled there or sent there, it's kept
 * there again (the library's).
 */
function useStops({ scrollRef, stopScroll }: StickToBottomInstance, hidden: boolean, measure: () => void) {
  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || hidden) return;
    stopsWith(scroll, stopScroll, measure);
    const toggle = (event: MouseEvent) => {
      if (clickedDisclosure(event)) stopScroll();
    };
    scroll.addEventListener("click", toggle, true);
    return () => scroll.removeEventListener("click", toggle, true);
  }, [scrollRef, hidden, stopScroll, measure]);
}

/**
 * Scrolled up from its bottom by the user in a way the library hears of only a moment later (its scrollbar dragged, a key; not
 * the wheel): no longer at its bottom from then on, before the messages that brings in sight are laid out (a long chat's are
 * only near where it's scrolled: styles.css), which it would take for the chat growing at its bottom and follow back down. Up,
 * not down (where the library, and what grows above, take it), and not the app's own (a kept chat put back where it was: the
 * library takes it to its bottom, as ever).
 */
function useScrolledUp({ scrollRef, state, stopScroll }: StickToBottomInstance, hidden: boolean, hiddenNow: RefObject<boolean>) {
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
  }, [scrollRef, hidden, hiddenNow, state, stopScroll]);
}

/** Its own box, which the library doesn't follow: made shorter or taller (the window, the input box), at its bottom, it stays there. */
function useBoxResized({ scrollRef, state }: StickToBottomInstance, hidden: boolean, measure: () => void) {
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || hidden) return;
    const resized = new ResizeObserver(() => {
      if (state.isAtBottom && !selecting(scroll)) scrollQuietly(scroll, state);
      flushSync(measure);
    });
    resized.observe(scroll);
    return () => resized.disconnect();
  }, [scrollRef, hidden, state, measure]);
}

/**
 * Says (`data-drawn`) the chat's been on screen a frame, each time it's shown: what shows by where it's scrolled (ScrollDown)
 * fades from then on, and is just there in the frame the chat opens in, or comes back in. Two frames on: one asked for before a
 * frame's drawn comes before it.
 */
function useDrawn(scrollRef: RefObject<HTMLElement | null>, shown: boolean) {
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || !shown) return;
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => (scroll.dataset["drawn"] = ""))));
    return () => {
      cancelAnimationFrame(frame);
      delete scroll.dataset["drawn"];
    };
  }, [scrollRef, shown]);
}

/** Near its end: within 70 of it, as the library has it (its isNearBottom). */
const NEAR = 70;

/**
 * Whether a chat's view is more than 70 from its end, as it's laid out: measured as it scrolls, and (`measure`) as what's in it
 * grows or shrinks and as the chat's shown or put back where it was, before that's drawn, so what shows by it (a button back down:
 * ScrollDown) is there in the chat's first frame, never a frame or two on, as the library's own sense of it comes. From an
 * observer of a size, at once (flushSync): React draws an update made there a frame on, and a run opened at the chat's end has
 * its ↓ in the frame it opens. Measured over a long reply streaming in: a look takes ~10 µs, none a long task, no frame slower.
 */
function useAway(scrollRef: RefObject<HTMLElement | null>, hiddenNow: RefObject<boolean>) {
  const [away, setAway] = useState(false);
  // What it last was: set only as it changes, so drawing it at once (flushSync) draws anything only as the ↓ comes or goes, never
  // the chat again for a look that found it as it was (each of a streaming reply's growths).
  const was = useRef(false);
  const measure = useCallback(() => {
    const scroll = scrollRef.current;
    if (!scroll || hiddenNow.current) return;
    const now = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > NEAR;
    if (now === was.current) return;
    was.current = now;
    setAway(now);
  }, [scrollRef, hiddenNow]);
  useEffect(() => {
    const scroll = scrollRef.current;
    scroll?.addEventListener("scroll", measure, { passive: true });
    return () => scroll?.removeEventListener("scroll", measure);
  }, [scrollRef, measure]);
  return { away, measure };
}

/**
 * A chat's scrolling: at its bottom as it grows, unless the user scrolls up; there before it's first drawn, once `ready`. The
 * library's first scroll, and its keeping up as the chat grows, come a frame late and wait while a mouse button is down (as it
 * is while a tab is pressed): this keeps up in the frame the chat changes, before the library's observer (made after this one)
 * looks. What the user opens or closes stays where it is, and the chat's no longer kept at its bottom (useStops). While `hidden`,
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
  const opened = useRef(false);
  const follow = useRef<ResizeObserver | null>(null);
  const content = useRef<HTMLElement | null>(null);
  const hiddenNow = useRef(hidden);
  const { away, measure } = useAway(scrollRef, hiddenNow);
  useStops(stick, hidden, measure);
  useScrolledUp(stick, hidden, hiddenNow);
  useBoxResized(stick, hidden, measure);
  useDrawn(scrollRef, ready && !hidden);
  const follows = useCallback(() => {
    follow.current ??= new ResizeObserver(() => {
      const scroll = scrollRef.current;
      if (!scroll || selecting(scroll)) return;
      // At its bottom, or past where the library keeps it (a pixel short of the end), which it would scroll back to.
      if (state.isAtBottom || scroll.scrollTop > state.targetScrollTop) scrollQuietly(scroll, state);
      flushSync(measure);
    });
    const shown = hiddenNow.current ? null : content.current;
    follow.current.disconnect();
    if (shown) follow.current.observe(shown);
    stickTo(shown);
  }, [scrollRef, state, stickTo, measure]);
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
      if (top !== undefined && top < state.targetScrollTop) stopScroll();
      else {
        // Restore before paint, even when the new bottom is above the old one (a taller window or a shorter reply).
        scrollQuietly(scrollRef.current, state);
        void scrollToBottom("instant");
      }
    }
    measure();
  }, [hidden, follows, scrollRef, savedTop, fromTop, state, stopScroll, scrollToBottom, measure]);
  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (!ready || hidden || opened.current || !scroll) return;
    opened.current = true;
    const top = fromTop ? 0 : readingTop(scroll, initial.current);
    if (top !== undefined && (fromTop || top < state.targetScrollTop)) {
      stopScroll();
      scrollQuietly(scroll, top);
    } else scrollQuietly(scroll, state);
    measure();
  }, [ready, scrollRef, state, hidden, fromTop, stopScroll, measure]);
  // At its very bottom at once, wherever it was, in the frame it's asked (the library's own comes a frame later), and kept there
  // as it grows: what a click brings back at its end (Undo reset) shown with it, never a frame of the chat where it was.
  const toEnd = useCallback(() => {
    void scrollToBottom("instant");
    if (scrollRef.current) scrollQuietly(scrollRef.current, state);
    measure();
  }, [scrollRef, scrollToBottom, state, measure]);
  // Kept at its end (the library's: even as what's added outruns it a moment), or within 70 of it as it's laid out (useAway): what a
  // button back down shows by (ScrollDown), from the chat's first frame.
  return { scrollRef, contentRef, scrollToBottom, toEnd, atBottom: state.isAtBottom || !away };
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

/**
 * A mouse button is down over a selection the chat moving would change (as the library sees it). Not one in the plan's steps: at
 * the chat's end, under what the reply's writing, they stay where they are by its following that end.
 */
let mouseDown = false;
document.addEventListener("mousedown", () => (mouseDown = true));
document.addEventListener("mouseup", () => (mouseDown = false));
document.addEventListener("click", () => (mouseDown = false));
function selecting(scroll: HTMLElement): boolean {
  const selection = mouseDown ? getSelection() : null;
  const within = selection?.rangeCount ? selection.getRangeAt(0).commonAncestorContainer : null;
  if (!within || (within instanceof Element ? within : within.parentElement)?.closest(".chat-plan")) return false;
  return within.contains(scroll) || scroll.contains(within);
}
