import { ListFilter } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Dropdown, type MenuEntry } from "./RightClickMenu";

/** What a board's sessions are told apart by. */
type FacetId = "status" | "group" | "creator" | "trigger";
/** One of a facet's choices: its icon and its name, as its menu entry has them. */
export type Choice = { key: string; name: string; icon: ReactNode };
export type Facet = { id: FacetId; name: string; choices: Choice[] };
/** What a session is, by each facet: several, for one that has the agents' under it too (its status). */
export type Facts = Readonly<Record<FacetId, readonly string[]>>;
/** What's picked: of each facet, any of these; none of one, whatever it is. */
type Filter = Readonly<Partial<Record<FacetId, readonly string[]>>>;

/** Each board's filter, by its key, as it was left since the app opened: back from a session, it's still on. */
let left: Readonly<Record<string, Filter>> = {};

export type BoardFilter = ReturnType<typeof useBoardFilter>;

/**
 * A board's one filter (docs/design.md, Filter), over every section of it at once (the user's call, Dec 26: "just add 1 global
 * filter", in place of one at each heading). Only what `facets` still offers is on: a person or a group gone, so is its pick.
 */
export function useBoardFilter(board: string, facets: readonly Facet[]) {
  const [all, setAll] = useState(left);
  useEffect(() => void (left = all), [all]);
  const set = (next: Filter) => setAll((was) => ({ ...was, [board]: next }));
  const picksOf = (facet: Facet) => facet.choices.filter((c) => all[board]?.[facet.id]?.includes(c.key));
  const toggle = (facet: Facet, choice: Choice) => {
    const was = picksOf(facet).map((c) => c.key);
    set({ ...all[board], [facet.id]: was.includes(choice.key) ? was.filter((k) => k !== choice.key) : [...was, choice.key] });
  };
  return {
    facets,
    picked: facets.flatMap(picksOf),
    /** Whether it leaves a session in: of each facet with picks, one of them is what it is. */
    keeps: (facts: Facts) =>
      facets.every((facet) => {
        const picks = picksOf(facet);
        return picks.length === 0 || picks.some((c) => facts[facet.id].includes(c.key));
      }),
    isOn: (facet: Facet, choice: Choice) => picksOf(facet).includes(choice),
    toggle,
    clear: () => set({}),
  };
}

/**
 * The board's filter, in its title bar beside its ⋯ (the user's call, Dec 26: "put it on the very top"): an icon button, the
 * icons of what's picked before its own; clicked, a menu of every choice, a group a facet, each in words with its icon, on or
 * off as it's clicked, the menu staying open; Clear under them while any is on.
 */
export function BoardFilterButton({ filter }: { filter: BoardFilter }) {
  const { facets, picked, isOn, toggle, clear } = filter;
  if (facets.every((f) => f.choices.length === 0)) return null;
  const entries: MenuEntry[] = facets.flatMap((facet, i): MenuEntry[] => [
    ...(i > 0 ? ["separator" as const] : []),
    { heading: facet.name },
    // Each icon in a room as wide as a face, so every entry's words start at one edge; its words name it, not its icon too.
    ...facet.choices.map((choice): MenuEntry => ({ id: `${facet.id}:${choice.key}`, label: choice.name, icon: <span className="menu-icon-room" aria-hidden>{choice.icon}</span>, checked: isOn(facet, choice), keep: true, run: () => toggle(facet, choice) })),
  ]);
  if (picked.length > 0) entries.push("separator", { label: "Clear", run: clear });
  const shown = picked.slice(0, SHOWN);
  return (
    <Dropdown
      align="end"
      tip="Filter"
      entries={entries}
      trigger={
        <button type="button" className="icon-button board-filter" aria-label="Filter" aria-description={picked.map((c) => c.name).join(", ") || undefined} data-on={picked.length > 0 || undefined}>
          {shown.map((c) => (
            // One with no icon (Idle), its name.
            <span key={c.key} className="filter-pick">{c.icon ?? c.name}</span>
          ))}
          {picked.length > SHOWN && <span className="filter-more">+{picked.length - SHOWN}</span>}
          <ListFilter size={14} />
        </button>
      }
    />
  );
}

/** How many picks its button shows, then how many more. */
const SHOWN = 4;
