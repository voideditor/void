import clsx from "clsx";
import { ChevronRight } from "lucide-react";

/**
 * What says a line folds, one everywhere (docs/design.md, Caret; Andrew's call, Dec 28: "should work consistently everywhere"): right
 * after its name, 10, pointing right while what it opens is closed and down while it's open. In a button that's `aria-expanded`
 * it turns by itself (ui.css); `open` is for one that's in none.
 */
export function Caret({ open }: { open?: boolean }) {
  return <ChevronRight size={10} className={clsx("caret", open && "open")} aria-hidden />;
}
