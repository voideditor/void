/** The release of the hover held now, if one is. */
let release: (() => void) | null = null;

/** What ends a held hover: the pointer moved (not only the page under it), a button or a key pressed, the wheel turned. */
const ENDS = ["pointermove", "pointerdown", "keydown", "wheel"] as const;

/**
 * A See more's (or See less's) hover, carried past its click (the user's call, Dec 23: "when u clcik see more in places, it
 * shoud carry the hover over to the see less so its clear ... (but obvously any mouse movement will refresh that state and give
 * you the hover of the element under ur mouse)"). What it opened (or shut) moves it from under the pointer: it keeps looking
 * pointed at (`data-hover-held`), and what's around it (its parent's rows: `data-hover-holding`, taking no pointer) never looks
 * pointed at in its place, till the pointer moves, a button or a key is pressed, or the wheel's turned. Only for a click of the
 * pointer (`detail`), never of a key.
 */
export function holdHover(event: { currentTarget: EventTarget | null; detail: number; clientX: number; clientY: number }) {
  const el = event.currentTarget;
  if (!(el instanceof HTMLElement) || event.detail === 0) return;
  release?.();
  const around = el.parentElement;
  el.dataset.hoverHeld = "";
  if (around) around.dataset.hoverHolding = "";
  const { clientX: x, clientY: y } = event;
  const end = (e: Event) => {
    // The page moving under a still pointer isn't the pointer moving.
    if (e.type === "pointermove" && e instanceof MouseEvent && e.clientX === x && e.clientY === y) return;
    release?.();
  };
  release = () => {
    delete el.dataset.hoverHeld;
    if (around) delete around.dataset.hoverHolding;
    for (const kind of ENDS) window.removeEventListener(kind, end, true);
    release = null;
  };
  for (const kind of ENDS) window.addEventListener(kind, end, { capture: true, passive: true });
}
