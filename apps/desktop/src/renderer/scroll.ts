import type { StickToBottomState } from "use-stick-to-bottom";

/** The nearest box round `el` that scrolls. */
export function scrollerOf(el: Element): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) if (/(auto|scroll)/.test(getComputedStyle(at).overflowY)) return at;
  return null;
}

/** What of a long chat is laid out only near where it's scrolled (styles.css: content-visibility). */
const LAID_OUT_NEAR = ".messages-inner > :is(.reply, .message-row, .user-message, .chat-message)";

/**
 * As a kept view's box leaves the page: each of its chats' messages kept as tall as it is now (inside its padding, as the
 * browser keeps it), which the browser forgets of one out of the page (back to its first guess). Back in the page, the chat's
 * laid out as it was, so where it was scrolled shows what it did. One not laid out at all (nothing of it shown) keeps what it
 * had.
 */
export function keepHeights(box: HTMLElement) {
  // Each kind's padding read once: they're all styled alike.
  const padding = new Map<string, number>();
  // Every height read, then every one written: a write between reads had the next read lay the chat out again, each of a
  // long chat's messages (a second and more for 500).
  const kept: [HTMLElement, number][] = [];
  for (const el of box.querySelectorAll<HTMLElement>(LAID_OUT_NEAR)) {
    const { height } = el.getBoundingClientRect();
    if (height === 0) continue;
    let around = padding.get(el.className);
    if (around === undefined) {
      const style = getComputedStyle(el);
      around = [style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth].reduce((sum, size) => sum + parseFloat(size), 0);
      padding.set(el.className, around);
    }
    kept.push([el, height - around]);
  }
  for (const [el, height] of kept) el.style.containIntrinsicBlockSize = `auto ${height}px`;
}

/**
 * Each chat's scrolling box's way to stop keeping it at its bottom (useChatScroll's: the library's stopScroll), and to see anew
 * whether it's away from its end (useAway).
 */
const chats = new WeakMap<HTMLElement, { stop: () => void; measure: () => void }>();

/** How the chat scrolled in `scroll` stops being kept at its bottom, and sees whether it's away from its end (useChatScroll). */
export function stopsWith(scroll: HTMLElement, stop: () => void, measure: () => void): void {
  chats.set(scroll, { stop, measure });
}

/** The chat scrolled in `scroll` no longer kept at its bottom, as when the user scrolls up: a message gone to in it stays in view. */
export function stopFollowing(scroll: HTMLElement | null): void {
  if (scroll) chats.get(scroll)?.stop();
}

/**
 * A chat's box the app has just scrolled to something in it (⌘F's match), `up` or down: told at once, not by its scroll event, a
 * frame later, so the button back down (ScrollDown) comes and goes in the frame that shows it there. No chat's: nothing.
 */
export function wentTo(scroll: Element, up: boolean): void {
  const chat = scroll instanceof HTMLElement ? chats.get(scroll) : undefined;
  if (up) chat?.stop();
  chat?.measure();
}

/** Where the app last scrolled each box itself (scrollQuietly), down from its top. */
const quietTop = new WeakMap<HTMLElement, number>();

/** Whether a box is where the app last scrolled it itself: a scroll that left it there was the app's, not the user's. */
export const scrolledQuietly = (scroll: HTMLElement) => quietTop.get(scroll) === scroll.scrollTop;

/** Boxes another's about to scroll for the app, by which ask: their next scroll heard is the app's own (scrollComing). */
const coming = new WeakMap<HTMLElement, object>();

/**
 * The next scroll of `scroll` heard, the app's own, as scrollQuietly's is: one the app's had another make (CodeMirror's own, in
 * its editor's measure, as this task ends or in the next frame; heard a frame after it, as one with any other in its frame).
 * None heard in two frames (it didn't move), it's forgotten: a scroll after it is the user's.
 */
export function scrollComing(scroll: HTMLElement) {
  const ask = {};
  coming.set(scroll, ask);
  requestAnimationFrame(() => requestAnimationFrame(() => coming.get(scroll) === ask && coming.delete(scroll)));
}

/** Show only the scrollbar being used. Keep the native thumb draggable and its gutter fixed between scrolls. */
export function installScrollbars() {
  const timers = new WeakMap<HTMLElement, number>();
  document.addEventListener("scroll", ({ target }) => {
    if (target instanceof HTMLElement && coming.delete(target)) quietTop.set(target, target.scrollTop);
    if (!(target instanceof HTMLElement) || (quietTop.has(target) && scrolledQuietly(target))) return;
    if (!timers.has(target)) target.dataset.scrolling = "";
    window.clearTimeout(timers.get(target));
    timers.set(target, window.setTimeout(() => {
      delete target.dataset.scrolling;
      timers.delete(target);
    }, 800));
  }, { capture: true, passive: true });
}

/**
 * Scrolls without macOS's overlay scrollbar showing, as it does for a script's scroll: it doesn't while the box can't scroll.
 * A scrollbar that takes room shows anyway: taking it away would lay the chat out again. Sideways too (`left`), the same way.
 * To follow a chat's bottom, write through useStickToBottom's setter: it recognizes its own scrolls, even upwards.
 */
export function scrollQuietly(scroll: HTMLElement, top: number | StickToBottomState, left = scroll.scrollLeft) {
  const toTop = Math.max(0, typeof top === "number" ? top : top.calculatedTargetScrollTop);
  const toLeft = Math.max(0, left);
  const down = scroll.scrollTop !== toTop;
  const across = scroll.scrollLeft !== toLeft;
  if (!down && !across) return;
  const overlayY = down && scroll.offsetWidth === scroll.clientWidth;
  const overlayX = across && scroll.offsetHeight === scroll.clientHeight;
  if (overlayY) scroll.style.overflowY = "hidden";
  if (overlayX) scroll.style.overflowX = "hidden";
  if (down) (typeof top === "number" ? scroll : top).scrollTop = toTop;
  if (across) scroll.scrollLeft = toLeft;
  if (overlayY) scroll.style.overflowY = "";
  if (overlayX) scroll.style.overflowX = "";
  quietTop.set(scroll, scroll.scrollTop);
}
