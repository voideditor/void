/** The board and Settings share one active link highlight. */
let putOut: (() => void) | null = null;

/** Restart the two flashes on each visit and clear the previous link immediately. */
export function light(el: HTMLElement): null {
  putOut?.();
  // A layout between, so its animation starts over.
  el.getBoundingClientRect();
  el.setAttribute("data-linked", "");
  const out = () => {
    el.removeAttribute("data-linked");
    el.removeEventListener("animationend", ended);
    if (putOut === out) putOut = null;
  };
  const ended = (e: AnimationEvent) => e.target === el && e.animationName === "linked" && out();
  el.addEventListener("animationend", ended);
  putOut = out;
  return null;
}
