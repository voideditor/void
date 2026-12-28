import clsx from "clsx";
import { ChevronRight } from "lucide-react";

/** Pointing right while what it opens is closed, down while it's open. `size`: 10 on a heading, as a project's in the sidebar. */
export function Caret({ open, size = 12 }: { open?: boolean; size?: 10 | 12 }) {
  return <ChevronRight size={size} className={clsx("caret", open && "open")} aria-hidden />;
}
