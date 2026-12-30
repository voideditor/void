import { Caret } from "./Caret";

/**
 * What folds or opens what's under a row that does something else clicked (docs/design.md, Caret): one everywhere, right after its name (a
 * project's and a session's in the sidebar and on the board, a turn's Modified files). It alone does it: the rest
 * of the row does whatever that does. Pointed at, a small background close round it, over the row's own fill (styles.css .row-expand).
 */
export function ExpandButton({ label, about, open, onToggle }: { label: string; about?: string; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="row-expand" aria-label={label} aria-description={about} aria-expanded={open} onClick={onToggle}>
      <Caret />
    </button>
  );
}

/**
 * A heading over rows it folds (a board's section, a part of the Background tab's list or a bot's Runs): a row as tall as theirs, looking
 * as a project's does in the sidebar (the user's call, Dec 27: "styled exactly like the project items in the left sidebar"), how many after
 * its name, then its caret (Andrew's call, Dec 28: "never on right side"). All of it folds them (Dec 27: "click anywhere not just the
 * caret"); pointed at, a row's background, and its caret one of its own, as ExpandButton's (Dec 29: "make it so the caret appears like a
 * button like the other carets in the sidebar"), though it does what the rest does.
 */
export function FoldHeading({ name, count, open, onToggle }: { name: string; count: number; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="kanban-heading" aria-expanded={open} onClick={onToggle}>
      <span className="label">{name}</span>
      <span className="kanban-count">{count}</span>
      <span className="heading-fold">
        <Caret />
      </span>
    </button>
  );
}
