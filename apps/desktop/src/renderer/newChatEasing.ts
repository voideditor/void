import { useLayoutEffect, useRef, type RefObject } from "react";

/** How long the box takes to open out (styles.css: its title and choices growing in as long). */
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

/**
 * Opened by the user (its arrows, or a second line typed: `byUser`): its choices (and its title, if it's shown) grow in
 * from nothing and its description eases from the height it had; folded by the user, the same backwards. Anything else
 * (another board's draft shown, coming back to one) is as it'll be at once. On .new-chat-box (`area`): react-dropzone's ref
 * on .new-chat would win over this one.
 */
export function useEasing(open: boolean, closing: boolean, onShut: () => void) {
  const area = useRef<HTMLDivElement>(null);
  const was = useRef({ open, closing, height: 0 });
  const opening = useRef(false);
  useLayoutEffect(() => {
    const textarea = area.current?.querySelector("textarea");
    if (!area.current || !textarea) return;
    const height = textarea.getBoundingClientRect().height;
    const grown = area.current.querySelectorAll<HTMLElement>(".composer-head, .composer-props");
    if (open && !was.current.open && opening.current) {
      textarea.animate(heights(was.current.height, height), EASE);
      for (const el of grown) el.animate([{ height: "0px", opacity: 0 }, { height: `${el.offsetHeight}px`, opacity: 1 }], EASE);
    } else if (closing && !was.current.closing) easeShut(textarea, grown, height, onShut);
    // Shut: as it'll be. Opened again while it eased shut, its title and choices too, held at nothing by their shrinking.
    else if (!closing && was.current.closing) for (const el of [textarea, ...grown]) for (const animation of el.getAnimations()) animation.cancel();
    was.current = { open, closing, height };
    opening.current = false;
  });
  return { area, byUser: () => void (opening.current = true) };
}

/**
 * Its title, shown by its T: grown in atop (as the box's choices grow in, opening it), the cursor in it. Taken away (`titled`
 * false, what's in it with it), by its T again or ⌫ in it emptied: shrunk away, the cursor back in the description.
 */
export function useTitleField(area: RefObject<HTMLDivElement | null>, onTitled: (titled: boolean) => void, focus: () => void) {
  const growing = useRef(false);
  useLayoutEffect(() => {
    const head = growing.current && area.current?.querySelector<HTMLElement>(".composer-head");
    growing.current = false;
    if (!head) return;
    head.animate([{ height: "0px", opacity: 0 }, { height: `${head.offsetHeight}px`, opacity: 1 }], EASE);
    head.querySelector("input")?.focus();
  });
  const gone = () => {
    onTitled(false);
    focus();
  };
  return {
    show: () => {
      growing.current = true;
      onTitled(true);
    },
    hide: () => {
      const head = area.current?.querySelector<HTMLElement>(".composer-head");
      if (head) head.animate([{ height: `${head.offsetHeight}px`, opacity: 1 }, { height: "0px", opacity: 0 }], { ...EASE, fill: "forwards" }).finished.then(gone, () => {});
      else gone();
    },
  };
}
