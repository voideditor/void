import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import type { AppState, ThreadInfo } from "../shared/types";
import { unfoldOnBoard } from "./foldedSessions";
import { useRevealing } from "./moved";
import { ownsRow } from "./openProjects";
import { savedIds, saveIds } from "./savedIds";
import type { useDropTarget } from "./sessionDrag";
import { agentsOf, holds, type Row } from "./TaskRow";
import { FoldHeading } from "./ui/ExpandButton";
import { holdHover } from "./ui/holdHover";

/**
 * The board's sections, top to bottom (the user's call, Dec 26: "so just pr bots, my sessions, team sessions"; what repeats, and what were
 * bots, are sessions with triggers): each folds.
 */
export type SectionId = "reviews" | "sessions" | "team";

/** Which sections are folded, each board's its own (`board`, whose): kept on this computer as they're left, as folded sessions are (the user's call, Dec 27). */
const FOLDED = "board-folded-sections";
let left = savedIds(FOLDED);

export function useFoldedSections(board: string) {
  const [all, setAll] = useState(left);
  useEffect(() => {
    if (all === left) return;
    left = all;
    saveIds(FOLDED, all);
  }, [all]);
  const keyOf = (id: SectionId) => `${board}:${id}`;
  const has = (id: SectionId) => all.has(keyOf(id));
  /** Folded, or opened. */
  const toggle = (id: SectionId) => setAll(new Set(has(id) ? [...all].filter((key) => key !== keyOf(id)) : [...all, keyOf(id)]));
  return { has, toggle, open: (id: SectionId) => has(id) && toggle(id) };
}

/** The teammate whose session it is; null, yours. */
export function teammateOf(state: AppState, row: Row): ThreadInfo["creator"] | null {
  if (ownsRow(row, state.accountId)) return null;
  return row.kind === "remote" ? { id: row.task.creatorId, name: row.task.creatorName } : (row.chat.creator ?? null);
}

/** The section a session's in. */
export function sectionOf(state: AppState, row: Row): SectionId {
  return teammateOf(state, row) ? "team" : "sessions";
}

/** Teammates' sessions (newest written to first), each one's together, A–Z. Names can coincide; one person can use several computers. */
export function byTeammate(state: AppState, rows: Row[]): Row[] {
  const who = (row: Row) => teammateOf(state, row) ?? { id: "", name: "" };
  return [...rows].sort((a, b) => who(a).name.localeCompare(who(b).name) || who(a).id.localeCompare(who(b).id));
}

/**
 * How many of a section's sessions show at first, as the sidebar's (Sidebar.tsx), and how many more each See more shows (the
 * user's call, Dec 22: "see more on the project board should show 50 more chats at a time"; the sidebar's stays ten).
 */
const FIRST = 10;
const MORE = 50;

/** How many See mores deep each section is: one, its first ten, if it's not there. */
type Pages = Readonly<Partial<Record<SectionId, number>>>;
const FIRST_PAGES: Pages = {};
/** How many sessions so many pages show: the first ten, then fifty for each See more. */
const shownBy = (pages: number) => FIRST + (pages - 1) * MORE;
/** The pages that show the session `at` (from 0) in its section. */
const pagesTo = (at: number) => (at < FIRST ? 1 : Math.ceil((at + 1 - FIRST) / MORE) + 1);

/** Each board's See mores, as they were left (`board`, whose); `show`: a section's gone on to as far as the session `at`, only when it isn't already, so it can run as the board's drawn. */
export function usePages(board: string) {
  const [all, setAll] = useState<Readonly<Record<string, Pages>>>({});
  const pagesOf = (id: SectionId) => (all[board] ?? FIRST_PAGES)[id] ?? 1;
  const set = (id: SectionId, to: number) => setAll((was) => ({ ...was, [board]: { ...was[board], [id]: to } }));
  return {
    /** Those of a section's rows that show. */
    shown: (id: SectionId, rows: Row[]) => rows.slice(0, shownBy(pagesOf(id))),
    more: (id: SectionId) => set(id, pagesOf(id) + 1),
    show: (id: SectionId, at: number) => at >= 0 && pagesTo(at) > pagesOf(id) && set(id, pagesTo(at)),
  };
}

/** A section's See more, under its rows, as the sidebar's: its words in --muted where their titles start; clicked, MORE more. */
export function SeeMore({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="list-item kanban-more" onClick={(e) => { holdHover(e); onClick(); }}>
      <span className="label">See more</span>
    </button>
  );
}

/** The chats over `chat` in `row`'s tree, `row`'s first. */
const over = (row: Row, chat: string): string[] => {
  const next = agentsOf(row).find((agent) => holds([agent], chat));
  return next ? [row.key, ...over(next, chat)] : [];
};

/** What's gone to on the board (View on board, `asked`; or Back), an agent's by its session's, till it's shown: told (`show`) as the board's drawn, so what's still in its way each time (a fold, a filter, a See more) is cleared; the sessions it's under, folded on the board, opened out for one asked for. */
export function useGoneTo(rows: Row[], show: (row: Row, asked: boolean) => void): void {
  const revealing = useRevealing();
  const row = revealing ? rows.find((r) => holds([r], revealing.key)) : undefined;
  if (revealing && row) show(row, revealing.asked);
  useLayoutEffect(() => {
    if (row && revealing?.asked) unfoldOnBoard(over(row, revealing.key));
  }, [revealing, row]);
}

/** A PR bot gone to on its board (View on board, from its row in the sidebar), till it's shown: PR bots opened (`open`) if they're folded. */
export function useBotGoneTo(bots: readonly { id: string }[], open: () => void): void {
  const revealing = useRevealing();
  if (revealing?.asked && bots.some((bot) => bot.id === revealing.key)) open();
}

/**
 * Something added to the board (`show`n: its section opened, if it's folded; the user's call, Dec 17: "if something gets added to
 * a category ... it should always do this"): a bot, a session. Not as a board's first drawn, or another's shown in its place
 * (`scope`), nor for a teammate's first seen (synced in as the app opens).
 */
export function useOpenAdded<Item extends { key: string; synced: boolean }>(scope: string, items: readonly Item[], show: (item: Item) => void): void {
  const keys = new Set(items.map((i) => i.key));
  const [seen, setSeen] = useState({ scope, keys });
  if (seen.scope === scope && seen.keys.size === keys.size && items.every((i) => seen.keys.has(i.key))) return;
  setSeen({ scope, keys });
  if (seen.scope !== scope) return;
  for (const item of items) if (!item.synced && !seen.keys.has(item.key)) show(item);
}

/** A section: its heading, all of it folding what's in it (`children`), and at its right end what adds to it (`tools`: a +). */
export function BoardSection({ id, name, count, folded, onFold, tools, drop, children }: {
  id: SectionId;
  name: string;
  count: number;
  folded: boolean;
  onFold: () => void;
  tools?: ReactNode;
  /** As a place a drag can end (sessionDrag.tsx). */
  drop?: ReturnType<typeof useDropTarget>;
  children: ReactNode;
}) {
  return (
    <section className="kanban-group" data-group={id} {...drop}>
      <FoldHeading name={name} count={count} open={!folded} onToggle={onFold} />
      <div className="heading-tools">{tools}</div>
      {!folded && children}
    </section>
  );
}
