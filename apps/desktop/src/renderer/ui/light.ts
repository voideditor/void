/** A project whose settings open at their end, Delete project lit (its menu's Delete project…): its id, till they've opened. */
let deleteLit: string | null = null;
export const lightDeleteOf = (projectId: string) => void (deleteLit = projectId);
export function takeDeleteLight(projectId: string): boolean {
  const lit = deleteLit === projectId;
  deleteLit = null;
  return lit;
}

/** What's lit in Settings: one thing at a time (a board's rows and a bot's Onboard me ring as it does, by the app: moved.ts). */
let putOut: (() => void) | null = null;

/** Restart the flash on each visit and clear the previous link immediately. */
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
  // Its flash's end (a card's row's, inside it: linked-in).
  const ended = (e: AnimationEvent) => e.target === el && (e.animationName === "linked" || e.animationName === "linked-in") && out();
  el.addEventListener("animationend", ended);
  putOut = out;
  return null;
}
