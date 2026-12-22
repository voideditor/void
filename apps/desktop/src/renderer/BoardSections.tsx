import type { ReactNode } from "react";
import type { AppState, ThreadInfo } from "../shared/types";
import { GROUPS } from "./boardStatus";
import { ownsRow } from "./openProjects";
import type { Row } from "./TaskRow";
import { Caret } from "./ui/Caret";

export type Person = NonNullable<ThreadInfo["creator"]>;
export type SessionGroup = { person: Person | null; own: boolean; rows: Row[] };

/** Keep the board's rank order within each account. Names can coincide; the same person can use several computers. */
export function byCreator(state: AppState, rows: Row[]): SessionGroup[] {
  const mine: SessionGroup = { person: state.cloud.me, own: true, rows: [] };
  const others = new Map<string, SessionGroup & { person: Person }>();
  for (const row of rows) {
    const person = row.kind === "remote" ? { id: row.task.creatorId, name: row.task.creatorName } : row.chat.creator;
    if (ownsRow(row, state) || !person) {
      mine.person ??= person ?? null;
      mine.rows.push(row);
      continue;
    }
    const group = others.get(person.id);
    if (group) group.rows.push(row);
    else others.set(person.id, { person, own: false, rows: [row] });
  }
  const groups: SessionGroup[] = [...others.values()].sort(({ person: a }, { person: b }) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  if (mine.rows.length) groups.unshift(mine);
  return groups;
}

/** One heading per status. Each person's rows form a separate drag area without a visual break. */
export function sectionsOf(creators: SessionGroup[], person: Person | null) {
  const visible = person ? creators.filter((c) => c.person?.id === person.id) : creators;
  return GROUPS.flatMap(([id, label]) => {
    const lists = visible.map((c) => ({ ...c, rows: c.rows.filter((row) => row.group === id) })).filter((c) => c.rows.length);
    const count = lists.reduce((sum, list) => sum + list.rows.length, 0);
    return count ? [{ id, label, lists, count }] : [];
  });
}

/** A group: its heading, folding its rows (`children`), and what's at the heading's right end (`add`, a + that adds to it: Bots'). */
export function BoardSection({ group, name, count, folded, onFold, add, children }: {
  group: string;
  name: string;
  count: number;
  folded: boolean;
  onFold: () => void;
  add?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="kanban-group" data-group={group}>
      <button type="button" className="kanban-heading" aria-expanded={!folded} onClick={onFold}>
        <Caret open={!folded} />
        <span className="label">{name}</span>
        <span className="kanban-count">{count}</span>
      </button>
      {add}
      {!folded && children}
    </section>
  );
}
