import { useState, type ReactNode } from "react";
import type { AppState, Bot, ThreadInfo } from "../shared/types";
import { useRevealing } from "./moved";
import { ownsRow } from "./openProjects";
import { holds, type Row } from "./TaskRow";
import { Caret } from "./ui/Caret";
import { holdHover } from "./ui/holdHover";

/**
 * The board's sections, top to bottom (the user's call, Dec 25: "3 categores - Sessions, Team, and Bots", "but bots on top"): each
 * folds. PR Review over them, and Repeats under Bots (the user's call, Dec 26: "Bring back Repeats and review bots as they were").
 */
export type SectionId = "reviews" | "bots" | "recurring" | "sessions" | "team";

/** The bot whose session a row is; none for a person's, or once its bot's deleted (it's its maker's then). */
export const botOf = (state: AppState, row: Row): Bot | undefined => (row.kind === "local" && row.chat.botId ? state.bots.find((b) => b.id === row.chat.botId) : undefined);

/** The teammate whose session it is; null, yours. */
export function teammateOf(state: AppState, row: Row): ThreadInfo["creator"] | null {
  if (ownsRow(row, state.accountId)) return null;
  return row.kind === "remote" ? { id: row.task.creatorId, name: row.task.creatorName } : (row.chat.creator ?? null);
}

/** The section a session's in. */
export function sectionOf(state: AppState, row: Row): SectionId {
  if (botOf(state, row)) return "bots";
  if (row.group === "recurring") return "recurring";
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

/** What's gone to on the board (View on board, `asked`; or Back), an agent's by its session's, till it's shown: told (`show`) as the board's drawn, so what's still in its way each time (a fold, a filter, a See more) is cleared. */
export function useGoneTo(rows: Row[], show: (row: Row, asked: boolean) => void): void {
  const revealing = useRevealing();
  const row = revealing ? rows.find((r) => holds([r], revealing.key)) : undefined;
  if (revealing && row) show(row, revealing.asked);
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

/** A section: its heading, folding what's in it (`children`), and what's at the heading's right end (`tools`: a + that adds to it, its filter). */
export function BoardSection({ id, name, count, folded, onFold, tools, children }: {
  id: SectionId;
  name: string;
  count: number;
  folded: boolean;
  onFold: () => void;
  tools?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="kanban-group" data-group={id}>
      <button type="button" className="kanban-heading" aria-expanded={!folded} onClick={onFold}>
        <span className="label">{name}</span>
        <span className="kanban-count">{count}</span>
        <Caret open={!folded} />
      </button>
      <div className="heading-tools">{tools}</div>
      {!folded && children}
    </section>
  );
}
