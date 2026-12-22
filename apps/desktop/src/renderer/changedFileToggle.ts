import type { MouseEvent, RefObject } from "react";
import { flushSync } from "react-dom";

/** The nearest box round `el` that scrolls: what its row sticks to the top of. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) if (/(auto|scroll)/.test(getComputedStyle(at).overflowY)) return at;
  return null;
}

/**
 * A file opened or folded (`change`), in any view of changes (a worktree's, a commit's, a pull request's). Folded with its row
 * stuck at the view's top (its lines scrolled past under it), the view's put back on it: its row at the top, right under
 * what the view has over it, never left as far down as it was, in some file after it.
 */
export function useFileToggle(box: RefObject<HTMLDivElement | null>, change: (open: boolean) => void, after: (() => void) | undefined) {
  return (open: boolean) => {
    const el = box.current;
    const scroller = el && scrollerOf(el);
    const header = el?.querySelector<HTMLElement>(".changed-file-header");
    const top = () => (scroller?.getBoundingClientRect().top ?? 0) + (header ? parseFloat(getComputedStyle(header).top) || 0 : 0);
    const stuck = !open && !!el && !!scroller && el.getBoundingClientRect().top < top();
    flushSync(() => change(open));
    if (stuck) scroller.scrollTop += el.getBoundingClientRect().top - top();
    after?.();
  };
}

/**
 * After the trigger folds a sticky file, the shorter list may put a different header under the same pointer.
 * Chromium updates :hover a frame later. Keep the highlight and buttons on the header now under it for that paint.
 */
export function hoverAfterFold({ currentTarget, target, detail, clientX, clientY }: MouseEvent<HTMLDivElement>) {
  if (!detail || !(target instanceof Element) || !target.closest('.changed-file-toggle[aria-expanded="false"]')) return;
  const under = document.elementFromPoint(clientX, clientY)?.closest(".changed-file-header");
  if (!under || under === currentTarget) return;
  currentTarget.setAttribute("data-fold-hover", "off");
  under.setAttribute("data-fold-hover", "on");
  requestAnimationFrame(() => requestAnimationFrame(() => {
    currentTarget.removeAttribute("data-fold-hover");
    under.removeAttribute("data-fold-hover");
  }));
}
