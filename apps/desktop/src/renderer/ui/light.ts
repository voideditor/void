/** A project whose settings open at their end, Delete project lit (its menu's Delete project…): its id, till they've opened. */
let deleteLit: string | null = null;
export const lightDeleteOf = (projectId: string) => void (deleteLit = projectId);
export function takeDeleteLight(projectId: string): boolean {
  const lit = deleteLit === projectId;
  deleteLit = null;
  return lit;
}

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
  // Its flashes' end (a card's row's, inside it: linked-in).
  const ended = (e: AnimationEvent) => e.target === el && (e.animationName === "linked" || e.animationName === "linked-in") && out();
  el.addEventListener("animationend", ended);
  putOut = out;
  return null;
}
