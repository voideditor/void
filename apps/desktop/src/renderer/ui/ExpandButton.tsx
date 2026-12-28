import { ChevronRight } from "lucide-react";
import { Caret } from "./Caret";

/**
 * What folds or opens what's under a row that does something else clicked (docs/design.md, Caret): one everywhere, right after its name (a
 * project's and a session's in the sidebar and on the board, a turn's Modified files). It alone does it: the rest
 * of the row does whatever that does. Pointed at, a button's background, over the row's own fill if it has one (styles.css .row-expand).
 */
export function ExpandButton({ label, about, open, onToggle }: { label: string; about?: string; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="row-expand" aria-label={label} aria-description={about} aria-expanded={open} onClick={onToggle}>
      <ChevronRight size={10} />
    </button>
  );
}

/**
 * A heading over rows it folds (a board's section, a part of the Background tab's list or a bot's Runs): a row as tall as theirs, looking
 * as a project's does in the sidebar (the user's call, Dec 27: "styled exactly like the project items in the left sidebar"), how many after
 * its name, but its caret at its far right. All of it a button, its caret none of its own (Dec 27: "click anywhere not just the caret").
 */
export function FoldHeading({ name, count, open, onToggle }: { name: string; count: number; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="kanban-heading" aria-expanded={open} onClick={onToggle}>
      <span className="label">{name}</span>
      <span className="kanban-count">{count}</span>
      <Caret open={open} size={10} />
    </button>
  );
}
