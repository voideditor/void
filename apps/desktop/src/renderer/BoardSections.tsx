import { useEffect, useState, type ReactNode } from "react";
import type { AppState, Bot, ThreadInfo } from "../shared/types";
import { useRevealing } from "./moved";
import { ownsRow } from "./openProjects";
import type { Row } from "./TaskRow";
import { Caret } from "./ui/Caret";
import { holdHover } from "./ui/holdHover";

type Person = NonNullable<ThreadInfo["creator"]>;
/** A person's sessions, newest written to first; `own`, yours (with no account, no person). */
export type SessionGroup = { person: Person | null; own: boolean; rows: Row[] };

/** Your card's key: your account can sign in or out while a board's shown. */
const ME = "me";
export const personKey = ({ person, own }: Omit<SessionGroup, "rows">): string => (own ? ME : (person?.id ?? ""));
/** A person as their card names them. */
export const personName = ({ person }: SessionGroup): string => person?.name ?? "You";

/** The bot whose session a row is; none for a person's, or once its bot's deleted (it's its maker's then). */
export const botOf = (state: AppState, row: Row): Bot | undefined => (row.kind === "local" && row.chat.botId ? state.bots.find((b) => b.id === row.chat.botId) : undefined);

/** Whose a session is, as its row and their card have it. */
function creatorOf(state: AppState, row: Row): Omit<SessionGroup, "rows"> {
  const person = row.kind === "remote" ? { id: row.task.creatorId, name: row.task.creatorName } : (row.chat.creator ?? null);
  return { person, own: ownsRow(row, state) || !person };
}

/** The card a session's under (its key): its bot's, or whose it is. */
export const cardOf = (state: AppState, row: Row): string => botOf(state, row)?.id ?? personKey(creatorOf(state, row));

/** Sessions by whose they are: yours first, your bots' among them, then teammates A–Z. Names can coincide; one person can use several computers. */
export function byCreator(state: AppState, rows: Row[]): SessionGroup[] {
  const mine: SessionGroup = { person: state.cloud.me, own: true, rows: [] };
  const others = new Map<string, SessionGroup & { person: Person }>();
  for (const row of rows) {
    const { person, own } = creatorOf(state, row);
    if (own || !person) {
      mine.person ??= person;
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

/** The board's sections, top to bottom (the user's calls, Dec 24 and 25: people and bots, then "the original Sessions list at the bottom"): each folds. */
export type SectionId = "people" | "bots" | "sessions";

/**
 * How many of a part's sessions show at first, as the sidebar's (Sidebar.tsx), and how many more each See more shows (the
 * user's call, Dec 22: "see more on the project board should show 50 more chats at a time"; the sidebar's stays ten).
 */
const FIRST = 10;
const MORE = 50;

/** The sessions in two parts, a line between them and each with its See more (the user's calls, Dec 22): yours, then your teammates'. */
type Part = "yours" | "team";
const PARTS = ["yours", "team"] as const;

/** How many pages each part shows: at first one, its first ten. */
type Pages = Readonly<Record<Part, number>>;
const FIRST_PAGES: Pages = { yours: 1, team: 1 };
/** How many sessions so many pages show: the first ten, then fifty for each See more. */
const shownBy = (pages: number) => FIRST + (pages - 1) * MORE;
/** The pages that show the session `at` (from 0) in its part. */
const pagesTo = (at: number) => (at < FIRST ? 1 : Math.ceil((at + 1 - FIRST) / MORE) + 1);

/** A person's list as it shows: its first `shown` rows. */
export type ShownList = SessionGroup & { shown: number };

/** The lists in their two parts, each showing as many sessions as its pages do (a teammate past those not at all), and whether there are more past them: its See more. */
function partsOf(lists: SessionGroup[], pages: Pages): Record<Part, { lists: ShownList[]; more: boolean }> {
  const partOf = (part: Part) => {
    let left = shownBy(pages[part]);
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

/** The rows as they're drawn, top to bottom: each part's first, none past its See more (what ⇧ picks along). */
export function drawnOf(lists: SessionGroup[], pages: Pages): Row[] {
  const { yours, team } = partsOf(lists, pages);
  return [...yours.lists, ...team.lists].flatMap((list) => list.rows.slice(0, list.shown));
}

/** Each board's See mores, as they were left (`board`, whose), and `show`: its parts' opened as far as a row that must show, only when it isn't already, so it can run as the board's drawn. */
export function usePages(board: string, lists: SessionGroup[]) {
  const [all, setAll] = useState<Readonly<Record<string, Pages>>>({});
  const pages = all[board] ?? FIRST_PAGES;
  const set = (part: Part, to: number) => setAll((was) => ({ ...was, [board]: { ...pages, [part]: to } }));
  const show = (key: string) => {
    for (const part of PARTS) {
      const at = lists.filter((l) => l.own === (part === "yours")).flatMap((l) => l.rows).findIndex((row) => row.key === key);
      if (at >= 0 && pagesTo(at) > pages[part]) set(part, pagesTo(at));
    }
  };
  return { pages, more: (part: Part) => set(part, pages[part] + 1), show };
}

/** The cards picked on each board, by its key, as they were left since the app opened: back from a session, they're still picked. */
let left: Readonly<Record<string, ReadonlySet<string>>> = {};
const NONE: ReadonlySet<string> = new Set();

/** A board's people and bots picked, whose sessions alone its list shows (the user's call, Dec 25: "use the selection(s) of the person/bot as the thing that filters"): none, everyone's. Of `cards`, those there. */
export function usePicked(board: string, cards: readonly string[]) {
  const [all, setAll] = useState(left);
  useEffect(() => void (left = all), [all]);
  const was = all[board] ?? NONE;
  const picked: ReadonlySet<string> = new Set(cards.filter((key) => was.has(key)));
  const set = (next: ReadonlySet<string>) => setAll((kept) => ({ ...kept, [board]: next }));
  return { picked, toggle: (key: string) => set(new Set(picked.has(key) ? [...picked].filter((k) => k !== key) : [...picked, key])), letGo: () => set(NONE) };
}

/** Someone's sessions past the first of a part, under its rows, as the sidebar's: its words in --muted where their titles start; clicked, MORE more. */
function SeeMore({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="list-item kanban-more" onClick={(e) => { holdHover(e); onClick(); }}>
      <span className="label">See more</span>
    </button>
  );
}

/** The sessions (`list` draws each person's): yours, a line, then your teammates', each part with its See more. */
export function SessionParts({ lists, pages, onMore, list }: { lists: SessionGroup[]; pages: Pages; onMore: (part: Part) => void; list: (list: ShownList) => ReactNode }) {
  const { yours, team } = partsOf(lists, pages);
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

/** What's gone to on the board (View on board, Back), till it's shown: told (`show`) as the board's drawn, so what's still in its way each time (a fold, the cards picked, a See more) is cleared. */
export function useGoneTo(rows: Row[], show: (row: Row) => void): void {
  const revealing = useRevealing();
  const row = revealing === null ? undefined : rows.find((r) => r.key === revealing);
  if (row) show(row);
}

/**
 * Something added to the board (`show`n: its section opened, if it's folded; the user's call, Dec 17: "if something gets added to
 * a category ... it should always do this"): a person, a bot, a session. Not as a board's first drawn, or another's shown in its
 * place (`scope`), nor for a teammate's first seen (synced in as the app opens).
 */
export function useOpenAdded<Item extends { key: string; synced: boolean }>(scope: string, items: readonly Item[], show: (item: Item) => void): void {
  const keys = new Set(items.map((i) => i.key));
  const [seen, setSeen] = useState({ scope, keys });
  if (seen.scope === scope && seen.keys.size === keys.size && items.every((i) => seen.keys.has(i.key))) return;
  setSeen({ scope, keys });
  if (seen.scope !== scope) return;
  for (const item of items) if (!item.synced && !seen.keys.has(item.key)) show(item);
}

/** A section: its heading, folding what's in it (`children`), and what's at the heading's right end (`add`, a + that adds to it). */
export function BoardSection({ id, name, count, folded, onFold, add, children }: {
  id: SectionId;
  name: string;
  count: number;
  folded: boolean;
  onFold: () => void;
  add?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="kanban-group" data-group={id}>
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
