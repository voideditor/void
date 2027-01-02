// A board's row gone to (View on board, Back to a board) and a bot's Onboard me ring as a moved row does (docs/design.md,
// Moved rows; moved.ts flash): a ring of --accent round it, fading slowly, inside its ::before (a row's) or round it (a
// button's), made by the app, not the CSS one a link into Settings lights (Lit, [data-linked]).

/**
 * Waits till the drawn element `selector` names (the first: a board kept hidden has its rows too) is flashing, and returns
 * the flash: its duration, what it's on ("::before", or "itself"), and whether it's ringed too.
 */
async function flashOf(page, selector, timeout = 5000) {
  const handle = await page.waitForFunction(
    (s) => {
      const el = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length > 0);
      // Its ring, made by the app (moved.ts), not by CSS (Lit's, or a row's --hover coming as it's pointed at).
      const fades = (a) => !(a instanceof CSSAnimation || a instanceof CSSTransition) && a.effect.getKeyframes().some((k) => "boxShadow" in k);
      const run = el && document.getAnimations().find((a) => a.effect?.target === el && a.playState === "running" && fades(a));
      return run ? { duration: run.effect.getTiming().duration, on: run.effect.pseudoElement ?? "itself", ringed: el.hasAttribute("data-linked") } : null;
    },
    selector,
    { timeout },
  );
  return handle.jsonValue();
}

module.exports = { flashOf };
