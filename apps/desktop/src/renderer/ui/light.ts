/** A project whose settings open at their end, what Delete project asks open over them (its menu's Delete project…): its id, till they've opened. */
let deleteLit: string | null = null;
export const lightDeleteOf = (projectId: string) => void (deleteLit = projectId);
export function takeDeleteLight(projectId: string): boolean {
  const lit = deleteLit === projectId;
  deleteLit = null;
  return lit;
}

/** What's lit, in Settings, a tab beside the chat or a board's box: one thing at a time (a board's rows and its Bots' + ring as it does, by the app: moved.ts). */
let putOut: (() => void) | null = null;

/** What's lit in `within`, out at once: a column showing another chat's tabs, which its own may be drawn in place of (Panes). */
export function putOutIn(within: HTMLElement | null): void {
  if (within?.querySelector("[data-linked]")) putOut?.();
}

/** Its flash, by its keyframes' name (ui.css): round it, inside it, or in its own outline's place. */
const FLASHES = new Set(["linked", "linked-in", "linked-on"]);

/** Restart the flash on each visit and clear the previous link immediately. */
export function light(el: HTMLElement): null {
  putOut?.();
  // A layout between, so its animation starts over.
  el.getBoundingClientRect();
  el.setAttribute("data-linked", "");
  const out = () => {
    el.removeAttribute("data-linked");
    el.removeEventListener("animationend", ended);
    el.removeEventListener("animationcancel", ended);
    if (putOut === out) putOut = null;
  };
  // Its flash's end (a card's row's or a tab's, inside it: linked-in); or its flash cut short, its page put out of sight (another
  // Settings page shown), which would light it again, stale, once it's shown again. Not the flash before's, cut short for this one
  // to start over, which says so only now: this one's going.
  const going = () => el.getAnimations().some((a) => a instanceof CSSAnimation && FLASHES.has(a.animationName));
  const ended = (e: AnimationEvent) => e.target === el && FLASHES.has(e.animationName) && !(e.type === "animationcancel" && going()) && out();
  el.addEventListener("animationend", ended);
  el.addEventListener("animationcancel", ended);
  putOut = out;
  return null;
}

/** A tab beside the chat the user's sent back to (shell.ts, goToTab): scrolled to in its bar if it's out of it, and lit. */
export function lightTab(tab: HTMLElement): void {
  tab.scrollIntoView({ block: "nearest", behavior: "instant" });
  light(tab);
}

/** What `selector` finds, focused and lit once it's drawn (a page just opened): looked for a second at most. */
export function lightOnceThere(selector: string, frames = 60): void {
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(selector);
    if (!el) {
      if (frames > 0) lightOnceThere(selector, frames - 1);
      return;
    }
    el.focus({ preventScroll: true });
    light(el);
  });
}
