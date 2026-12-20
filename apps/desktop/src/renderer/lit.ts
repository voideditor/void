/** What's lit, put out by this: one thing at a time. */
let putOut: (() => void) | null = null;

/**
 * Lights what the user's sent to (docs/design.md, Lit: ui.css's `[data-linked]`, a ring flashing twice): a link's into
 * Settings, a bot's Onboard me as its onboarding's closed into it. On each visit the flashes start over, and the one lit
 * before is put out at once.
 */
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
  const ended = (e: AnimationEvent) => e.target === el && out();
  el.addEventListener("animationend", ended);
  putOut = out;
  return null;
}
