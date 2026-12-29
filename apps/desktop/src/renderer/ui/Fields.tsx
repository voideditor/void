import clsx from "clsx";
import type { KeyboardEvent, ReactNode } from "react";

/** Keys typed in a menu's fields stay in them: the menu would take them (its letters, its arrows, Tab), all but Escape, which closes it. */
export const ownKeys = (e: KeyboardEvent) => e.key !== "Escape" && e.stopPropagation();

/**
 * A line of a menu's fields (docs/design.md, Fields in a menu: a trigger's schedule, its pull requests): its name, a word in a column of
 * its own (Repeat, At, Into), then its fields. `top`: its fields may take more lines than one (chips, a few checkboxes), its name level
 * with their first.
 */
export function FieldsLine({ label, top = false, children }: { label: string; top?: boolean; children: ReactNode }) {
  return (
    <div className={clsx("fields-line", top && "top")}>
      <span className="fields-label">{label}</span>
      {children}
    </div>
  );
}
