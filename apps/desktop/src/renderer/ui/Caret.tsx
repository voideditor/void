import clsx from "clsx";
import { ChevronRight } from "lucide-react";

/**
 * What says a line folds, one everywhere (docs/design.md, Caret; Andrew's call, Dec 28: "should work consistently everywhere"): right
 * after its name, 10, pointing right while what it opens is closed and down while it's open. In a button that's `aria-expanded`
 * it turns by itself (ui.css); `open` is for one that's in none. `room`: a line that could fold but has nothing to open now (a
 * plugin not connected), its room kept and nothing in it, so nothing moves as it comes, as a tab that can't close has no ×.
 */
export function Caret({ open, room }: { open?: boolean; room?: boolean }) {
  return <ChevronRight size={10} className={clsx("caret", open && "open")} data-room={room || undefined} aria-hidden />;
}
