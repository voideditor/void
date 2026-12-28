import type { KeyboardEvent, ReactNode } from "react";
import { Tip } from "../Tip";

/** Keys typed in a menu's fields stay in them: the menu would take them (its letters, its arrows, Tab), all but Escape, which closes it. */
export const ownKeys = (e: KeyboardEvent) => e.key !== "Escape" && e.stopPropagation();

/**
 * A line of a menu's fields (docs/design.md, Fields in a menu: a trigger's schedule, its pull requests): what it's about, an icon in a
 * column of its own (its tooltip, `about`, its name; none where the fields say it), then its fields. `kind`: its icon is its fields'
 * kind's, unseen under a trigger's row, which has it already.
 */
export function FieldsLine({ icon, about, kind = false, children }: { icon?: ReactNode; about?: string; kind?: boolean; children: ReactNode }) {
  const mark = <span className={kind ? "fields-icon fields-kind" : "fields-icon"}>{icon}</span>;
  return (
    <div className="fields-line">
      {about ? <Tip label={about}>{mark}</Tip> : mark}
      {children}
    </div>
  );
}
