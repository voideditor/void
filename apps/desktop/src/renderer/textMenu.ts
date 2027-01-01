import type { MouseEvent as ReactMouseEvent } from "react";

/**
 * Where text's own right-click menu opens (docs/design.md, Text's menu; main/textMenu.ts makes it): in a field, on words that
 * can be selected (with a menu only once some are), on a link, in a terminal. Anywhere else, none; and what has a menu of the
 * app's (RightClickMenu) keeps it, but for a field in it, or words selected in it. A right-click selects nothing
 * (preload/rightClick.ts).
 */

const inField = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea"));

/** The words selected, right-clicked. */
function onSelected({ clientX, clientY }: MouseEvent): boolean {
  const selection = getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  const at = document.caretPositionFromPoint(clientX, clientY);
  return at !== null && selection.getRangeAt(0).isPointInRange(at.offsetNode, at.offset);
}

/** Right-clicked where the app has a menu: whether text's opens instead. */
export const isForText = ({ nativeEvent }: ReactMouseEvent): boolean => inField(nativeEvent.target) || onSelected(nativeEvent);

/** Keeps the app's menu (Radix's) shut and leaves the event to Chromium, which preventDefault wouldn't: Radix reads only this. */
export function leaveToText(event: ReactMouseEvent): void {
  event.defaultPrevented = true;
}

/** Once, as the window starts (main.tsx): no menu for words selected elsewhere, where what's right-clicked isn't text. */
export function installTextMenu(): void {
  // Last, after whatever's right-clicked has had it.
  window.addEventListener("contextmenu", (e) => {
    const { target } = e;
    // With a menu of the app's open, all of the page is its root's.
    const text = target instanceof Element && target !== document.documentElement && (inField(target) || target.closest("a[href], .xterm") || getComputedStyle(target).userSelect !== "none");
    if (!text) e.preventDefault();
  });
}
