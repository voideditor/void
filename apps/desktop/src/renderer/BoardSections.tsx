import { useState, type ReactNode } from "react";
import type { AppState, ThreadInfo } from "../shared/types";
import { GROUPS, type GroupId } from "./boardStatus";
import { useRevealing } from "./moved";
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

/** One heading per status. Each person's rows form a separate drag area; yours and your teammates' are its two parts (partsOf). */
export function sectionsOf(creators: SessionGroup[], person: Person | null) {
  const visible = person ? creators.filter((c) => c.person?.id === person.id) : creators;
  return GROUPS.flatMap(([id, label]) => {
    const lists = visible.map((c) => ({ ...c, rows: c.rows.filter((row) => row.group === id) })).filter((c) => c.rows.length);
    const count = lists.reduce((sum, list) => sum + list.rows.length, 0);
    return count ? [{ id, label, lists, count }] : [];
  });
}

/** How many of a part's sessions show at a time, as the sidebar's (Sidebar.tsx); See more shows as many again. */
const PAGE = 10;

/**
 * A status's sessions in two parts, a line between them and each with its See more (the user's calls, Dec 22): yours, then
 * your teammates'.
 */
export type Part = "yours" | "team";
const PARTS = ["yours", "team"] as const;

/** How many pages each status's parts show, by `${status}:${part}`: one, if it's not there. */
type Pages = Readonly<Record<string, number>>;
const NO_PAGES: Pages = {};
const pagesOf = (pages: Pages, group: GroupId, part: Part) => pages[`${group}:${part}`] ?? 1;

/** A person's list as it shows: its first `shown` rows. All of them are kept, so a drag ranks them among the rest too. */
export type ShownList = SessionGroup & { shown: number };

/**
 * A status's lists in their two parts, each showing its first pages × PAGE sessions (a teammate past those not at all), and
 * whether there are more past them: its See more.
 */
function partsOf(group: GroupId, lists: SessionGroup[], pages: Pages): Record<Part, { lists: ShownList[]; more: boolean }> {
  const partOf = (part: Part) => {
    let left = pagesOf(pages, group, part) * PAGE;
    const shown: ShownList[] = [];
    for (const list of lists.filter((l) => l.own === (part === "yours"))) {
      const count = Math.min(left, list.rows.length);
      if (count > 0) shown.push({ ...list, shown: count });
      left -= list.rows.length;
    }
    return { lists: shown, more: left < 0 };
  };
  return { yours: partOf("yours"), team: partOf("team") };
}

/**
 * Each board's See mores, as they were left (`board`, whose), and `show`: its parts' See mores opened as far as rows that must
 * show (one View on board goes to, or one come into its status), only when they're not shown already, so it can run as the
 * board's drawn.
 */
export function usePages(board: string, sections: readonly { id: GroupId; lists: SessionGroup[] }[]) {
  const [all, setAll] = useState<Readonly<Record<string, Pages>>>({});
  const pages = all[board] ?? NO_PAGES;
  const set = (next: Pages) => setAll((was) => ({ ...was, [board]: next }));
  const more = (group: GroupId, part: Part) => set({ ...pages, [`${group}:${part}`]: pagesOf(pages, group, part) + 1 });
  const show = (keys: ReadonlySet<string>) => {
    let next: Record<string, number> | null = null;
    for (const { id, lists } of sections) {
      for (const part of PARTS) {
        const rows = lists.filter((l) => l.own === (part === "yours")).flatMap((l) => l.rows);
        const at = rows.reduce((last, row, i) => (keys.has(row.key) ? i : last), -1);
        const need = Math.floor(at / PAGE) + 1;
        if (at >= 0 && need > pagesOf(next ?? pages, id, part)) (next ??= { ...pages })[`${id}:${part}`] = need;
      }
    }
    if (next) set(next);
  };
  return { pages, more, show };
}

/** A part's See more, under its rows, as the sidebar's: its words in --muted where their titles start; clicked, PAGE more. */
function SeeMore({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="list-item kanban-more" onClick={onClick}>
      <span className="label">See more</span>
    </button>
  );
}

/** A status's sessions (`list` draws each person's): yours, a line, then your teammates', each part with its See more. */
export function SessionParts({ group, lists, pages, onMore, list }: { group: GroupId; lists: SessionGroup[]; pages: Pages; onMore: (part: Part) => void; list: (list: ShownList) => ReactNode }) {
  const { yours, team } = partsOf(group, lists, pages);
  return (
    <>
      {yours.lists.map(list)}
      {yours.more && <SeeMore onClick={() => onMore("yours")} />}
      {yours.lists.length > 0 && team.lists.length > 0 && <hr className="kanban-divider" />}
      {team.lists.map(list)}
      {team.more && <SeeMore onClick={() => onMore("team")} />}
    </>
  );
}

type Revealed = { folded: ReadonlySet<GroupId | "bots">; person: Person | null; unfold: (id: GroupId) => void; unfilter: () => void; show: (keys: ReadonlySet<string>) => void };

/** View on board opens the task's group and reveals its row even when filtered out or past its part's See more. */
export function useRevealed(creators: SessionGroup[], board: Revealed) {
  const revealing = useRevealing();
  if (!revealing) return;
  for (const { person, rows } of creators) {
    const shown = rows.find((r) => r.key === revealing);
    if (!shown) continue;
    if (board.folded.has(shown.group)) board.unfold(shown.group);
    if (board.person && person?.id !== board.person.id) board.unfilter();
    board.show(new Set([revealing]));
    return;
  }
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
