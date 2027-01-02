import clsx from "clsx";
import { ListFilter } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Dropdown, type MenuEntry } from "./RightClickMenu";

/** What a list's rows are told apart by: a board's sessions, and (`type`) what the Background tab lists. */
type FacetId = "status" | "group" | "creator" | "trigger" | "type";
/** One of a facet's choices: its icon and its name, as its menu entry has them. */
export type Choice = { key: string; name: string; icon: ReactNode };
/** `name`: over its choices in the menu; none for a list's only one (Background's: Andrew's call, Dec 29). */
export type Facet = { id: FacetId; name?: string; choices: Choice[] };
/** What a row is, by each of its list's facets: several, for a session that has the agents' under it too (its status). */
export type Facts = Readonly<Partial<Record<FacetId, readonly string[]>>>;
/** What's picked: of each facet, any of these; none of one, whatever it is. */
type Filter = Readonly<Partial<Record<FacetId, readonly string[]>>>;

/** Each list's filter, by its key, as it was left since the app opened: back from a session, a board's is still on. */
let left: Readonly<Record<string, Filter>> = {};

export type Filtering = ReturnType<typeof useFilter>;

/**
 * A list's one filter (docs/design.md, Filter; `list`, whose), over every section of it at once (the user's call, Dec 26: "just add 1
 * global filter", in place of one at each heading): a board's, or one of the Background tab's two (Running's, Past's). Only what `facets` still offers is on: a person or a group gone, so is its pick.
 */
export function useFilter(list: string, facets: readonly Facet[]) {
  const [all, setAll] = useState(left);
  // Its own alone: another list's (the Background tab has one a heading) may have changed since.
  const own = all[list];
  useEffect(() => {
    if (own) left = { ...left, [list]: own };
  }, [list, own]);
  const set = (next: Filter) => setAll((was) => ({ ...was, [list]: next }));
  const picksOf = (facet: Facet) => facet.choices.filter((c) => all[list]?.[facet.id]?.includes(c.key));
  const toggle = (facet: Facet, choice: Choice) => {
    const was = picksOf(facet).map((c) => c.key);
    set({ ...all[list], [facet.id]: was.includes(choice.key) ? was.filter((k) => k !== choice.key) : [...was, choice.key] });
  };
  return {
    facets,
    picked: facets.flatMap(picksOf),
    /** Whether it leaves a row in: of each facet with picks, one of them is what it is. */
    keeps: (facts: Facts) =>
      facets.every((facet) => {
        const picks = picksOf(facet);
        return picks.length === 0 || picks.some((c) => facts[facet.id]?.includes(c.key));
      }),
    isOn: (facet: Facet, choice: Choice) => picksOf(facet).includes(choice),
    toggle,
    clear: () => set({}),
  };
}

/**
 * A list's filter, at its top right: a board's in its title bar beside its ⋯ (the user's call, Dec 26: "put it on the very top"), the
 * Background tab's over each heading's end (Dec 27: "both running and past should have a filter icon"; `small`, as what's there is, and with nothing
 * picked shown as a board heading's + is, while its heading's pointed at: Andrew's call, Dec 29). An icon button, the
 * icons of what's picked before its own; clicked, a menu of every choice, a group a facet, each in words with its icon, on or
 * off as it's clicked, the menu staying open; Clear under them while any is on.
 */
export function FilterButton({ filter, small = false }: { filter: Filtering; small?: boolean }) {
  const { facets, picked, isOn, toggle, clear } = filter;
  if (facets.every((f) => f.choices.length === 0)) return null;
  const entries: MenuEntry[] = facets.flatMap((facet, i): MenuEntry[] => [
    ...(i > 0 ? ["separator" as const] : []),
    ...(facet.name ? [{ heading: facet.name }] : []),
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
        <button type="button" className={clsx("icon-button filter-button", small && "small", small && picked.length === 0 && "heading-add")} aria-label="Filter" aria-description={picked.map((c) => c.name).join(", ") || undefined} data-on={picked.length > 0 || undefined}>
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
