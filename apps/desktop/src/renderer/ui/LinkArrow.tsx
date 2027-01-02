import { ArrowUpRight } from "lucide-react";

/** What ends a link to somewhere else (docs/design.md, Link): the arrow, over a space of its width, so the words' underline runs on under it. */
export function LinkArrow() {
  return (
    <span className="away" aria-hidden>
      <ArrowUpRight size={12} />
    </span>
  );
}
