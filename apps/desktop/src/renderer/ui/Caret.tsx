import clsx from "clsx";
import { ChevronRight } from "lucide-react";

/** Pointing right while what it opens is closed, down while it's open. */
export function Caret({ open }: { open?: boolean }) {
  return <ChevronRight size={12} className={clsx("caret", open && "open")} aria-hidden />;
}
