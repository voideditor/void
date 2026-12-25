import { useState, type ReactNode } from "react";
import type { AppState, ThreadInfo } from "../shared/types";
import { useRevealing } from "./moved";
import { ownsRow } from "./openProjects";
import { holds, type Row } from "./TaskRow";
import { Caret } from "./ui/Caret";
import { holdHover } from "./ui/holdHover";

export type Person = NonNullable<ThreadInfo["creator"]>;
export type SessionGroup = { person: Person | null; own: boolean; rows: Row[] };

/** Keep the board's rank order within each account. Names can coincide; the same person can use several computers. */
export function byCreator(state: AppState, rows: Row[]): SessionGroup[] {
  const mine: SessionGroup = { person: state.cloud.me, own: true, rows: [] };
  const others = new Map<string, SessionGroup & { person: Person }>();
  for (const row of rows) {
    const person = row.kind === "remote" ? { id: row.task.creatorId, name: row.task.creatorName } : row.chat.creator;
    if (ownsRow(row, state.accountId) || !person) {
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

/** One heading per section. Each person's rows are a list of their own; yours and your teammates' are its two parts (partsOf). */
export function sectionsOf(creators: SessionGroup[], person: Person | null) {
  const visible = person ? creators.filter((c) => c.person?.id === person.id) : creators;
  return SECTIONS.flatMap(([id, label]) => {
    const lists = visible.map((c) => ({ ...c, rows: c.rows.filter((row) => sectionOf(row) === id) })).filter((c) => c.rows.length);
    const count = lists.reduce((sum, list) => sum + list.rows.length, 0);
    return count ? [{ id, label, lists, count }] : [];
  });
}

/**
 * How many of a part's sessions show at first, as the sidebar's (Sidebar.tsx), and how many more each See more shows (the
 * user's call, Dec 22: "see more on the project board should show 50 more chats at a time"; the sidebar's stays ten).
 */
const FIRST = 10;
const MORE = 50;

/**
 * A section's sessions in two parts, a line between them and each with its See more (the user's calls, Dec 22): yours, then
 * your teammates'.
 */
export type Part = "yours" | "team";
const PARTS = ["yours", "team"] as const;

/** How many pages each section's parts show, by `${section}:${part}`: one (its first ten), if it's not there. */
type Pages = Readonly<Record<string, number>>;
const NO_PAGES: Pages = {};
const pagesOf = (pages: Pages, group: SectionId, part: Part) => pages[`${group}:${part}`] ?? 1;
/** How many sessions so many pages show: the first ten, then fifty for each See more. */
const shownBy = (pages: number) => FIRST + (pages - 1) * MORE;
/** The pages that show the session `at` (from 0) in its part. */
const pagesTo = (at: number) => (at < FIRST ? 1 : Math.ceil((at + 1 - FIRST) / MORE) + 1);

/** A person's list as it shows: its first `shown` rows. */
export type ShownList = SessionGroup & { shown: number };

/**
 * A section's lists in their two parts, each showing as many sessions as its pages do (shownBy; a teammate past those not
 * at all), and whether there are more past them: its See more.
 */
function partsOf(group: SectionId, lists: SessionGroup[], pages: Pages): Record<Part, { lists: ShownList[]; more: boolean }> {
  const partOf = (part: Part) => {
    let left = shownBy(pagesOf(pages, group, part));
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

/** A section's rows as they're drawn, top to bottom: each part's first, none past its See more (what ⇧ picks along). */
export function drawnOf({ id, lists }: { id: SectionId; lists: SessionGroup[] }, pages: Pages): Row[] {
  const { yours, team } = partsOf(id, lists, pages);
  return [...yours.lists, ...team.lists].flatMap((list) => list.rows.slice(0, list.shown));
}

/**
 * Each board's See mores, as they were left (`board`, whose), and `show`: its parts' See mores opened as far as rows that must
 * show (one View on board goes to, or one come into its section), only when they're not shown already, so it can run as the
 * board's drawn.
 */
export function usePages(board: string, sections: readonly { id: SectionId; lists: SessionGroup[] }[]) {
  const [all, setAll] = useState<Readonly<Record<string, Pages>>>({});
  const pages = all[board] ?? NO_PAGES;
  const set = (next: Pages) => setAll((was) => ({ ...was, [board]: next }));
  const more = (group: SectionId, part: Part) => set({ ...pages, [`${group}:${part}`]: pagesOf(pages, group, part) + 1 });
  const show = (keys: ReadonlySet<string>) => {
    let next: Record<string, number> | null = null;
    for (const { id, lists } of sections) {
      for (const part of PARTS) {
        const rows = lists.filter((l) => l.own === (part === "yours")).flatMap((l) => l.rows);
        const at = rows.reduce((last, row, i) => (keys.has(row.key) ? i : last), -1);
        const need = pagesTo(at);
        if (at >= 0 && need > pagesOf(next ?? pages, id, part)) (next ??= { ...pages })[`${id}:${part}`] = need;
      }
    }
    if (next) set(next);
  };
  return { pages, more, show };
}

/** A part's See more, under its rows, as the sidebar's: its words in --muted where their titles start; clicked, MORE more. */
function SeeMore({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="list-item kanban-more" onClick={(e) => { holdHover(e); onClick(); }}>
      <span className="label">See more</span>
    </button>
  );
}

/** A section's sessions (`list` draws each person's): yours, a line, then your teammates', each part with its See more. */
export function SessionParts({ group, lists, pages, onMore, list }: { group: SectionId; lists: SessionGroup[]; pages: Pages; onMore: (part: Part) => void; list: (list: ShownList) => ReactNode }) {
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

type Revealed = { folded: ReadonlySet<SectionId | "bots">; person: Person | null; unfold: (id: SectionId) => void; unfilter: () => void; show: (keys: ReadonlySet<string>) => void };

/** View on board opens the task's section and reveals its row (an agent's, under its session's) even when filtered out or past its part's See more. */
export function useRevealed(creators: SessionGroup[], board: Revealed) {
  const revealing = useRevealing();
  if (!revealing) return;
  for (const { person, rows } of creators) {
    const shown = rows.find((r) => holds([r], revealing));
    if (!shown) continue;
    if (board.folded.has(sectionOf(shown))) board.unfold(sectionOf(shown));
    if (board.person && person?.id !== board.person.id) board.unfilter();
    board.show(new Set([shown.key]));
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
        <span className="label">{name}</span>
        <span className="kanban-count">{count}</span>
        <Caret open={!folded} />
      </button>
      {add}
      {!folded && children}
    </section>
  );
}
