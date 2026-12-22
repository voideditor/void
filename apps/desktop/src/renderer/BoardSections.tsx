import type { ReactNode } from "react";
import type { AppState, ThreadInfo } from "../shared/types";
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

/**
 * The board's sections under its Bots: Repeats (those asked again on a schedule), then Sessions, all the rest, whatever
 * they're doing: no statuses to sort them into (the user's call, Dec 21: "all sessions should just go in Sessions").
 */
export const SECTIONS = [["recurring", "Repeats"], ["sessions", "Sessions"]] as const;
export type SectionId = (typeof SECTIONS)[number][0];
export const sectionOf = (row: Row): SectionId => (row.group === "recurring" ? "recurring" : "sessions");

/** One heading per section. Each person's rows are a list of their own, without a visual break. */
export function sectionsOf(creators: SessionGroup[], person: Person | null) {
  const visible = person ? creators.filter((c) => c.person?.id === person.id) : creators;
  return SECTIONS.flatMap(([id, label]) => {
    const lists = visible.map((c) => ({ ...c, rows: c.rows.filter((row) => sectionOf(row) === id) })).filter((c) => c.rows.length);
    const count = lists.reduce((sum, list) => sum + list.rows.length, 0);
    return count ? [{ id, label, lists, count }] : [];
  });
}

export function BoardSection({ group, name, count, folded, onFold, children }: {
  group: string;
  name: string;
  count: number;
  folded: boolean;
  onFold: () => void;
  children: ReactNode;
}) {
  return (
    <section className="kanban-group" data-group={group}>
      <button type="button" className="kanban-heading" aria-expanded={!folded} onClick={onFold}>
        <Caret open={!folded} />
        <span className="label">{name}</span>
        <span className="kanban-count">{count}</span>
      </button>
      {!folded && children}
    </section>
  );
}
