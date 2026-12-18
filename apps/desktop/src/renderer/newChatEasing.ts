import { useLayoutEffect, useRef } from "react";

/** How long the box takes to open out or fold: a fifth of a second. */
const EASE: KeyframeAnimationOptions = { duration: 200, easing: "ease" };

const heights = (from: number, to: number): Keyframe[] => [{ height: `${from}px`, minHeight: `${from}px` }, { height: `${to}px`, minHeight: `${to}px` }];

/** Its height folded, measured as it'll be (not opened out); it stays there (fill) till its title and choices are gone. */
function easeShut(textarea: HTMLTextAreaElement, grown: Iterable<HTMLElement>, from: number, onShut: () => void) {
  const composer = textarea.closest(".composer-box");
  composer?.classList.remove("opened");
  const to = textarea.getBoundingClientRect().height;
  composer?.classList.add("opened");
  const shut: KeyframeAnimationOptions = { ...EASE, fill: "forwards" };
  textarea.animate(heights(from, to), shut).finished.then(onShut, () => {});
  for (const el of grown) el.animate([{ height: `${el.offsetHeight}px`, opacity: 1 }, { height: "0px", opacity: 0 }], shut);
}

/** Ease the title, description and priority when toggling options. Typing and switching drafts stay instant. */
export function useEasing(open: boolean, closing: boolean, onShut: () => void) {
  const area = useRef<HTMLDivElement>(null);
  const was = useRef({ open, closing, height: 0 });
  useLayoutEffect(() => {
    const textarea = area.current?.querySelector("textarea");
    if (!area.current || !textarea) return;
    const grown = area.current.querySelectorAll<HTMLElement>(".composer-head, .composer-props");
    // Reopening mid-fold must release the old animations' final heights before measuring again.
    if (!closing && was.current.closing) for (const el of [textarea, ...grown]) for (const animation of el.getAnimations()) animation.cancel();
    const height = textarea.getBoundingClientRect().height;
    if (open && !was.current.open) {
      textarea.animate(heights(was.current.height, height), EASE);
      for (const el of grown) el.animate([{ height: "0px", opacity: 0 }, { height: `${el.offsetHeight}px`, opacity: 1 }], EASE);
    } else if (closing && !was.current.closing) easeShut(textarea, grown, height, onShut);
    was.current = { open, closing, height };
  });
  return area;
}
