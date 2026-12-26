import clsx from "clsx";
import { ListFilter } from "lucide-react";
import { Popover } from "radix-ui";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { SectionId } from "./BoardSections";
import { usePopupBounds } from "./popups";
import { Tip } from "./Tip";

/** What a section's sessions are told apart by. */
type FacetId = "status" | "creator" | "group";
/** One of a facet's choices: its icon, and its name, said at the picker's foot. */
export type Choice = { key: string; name: string; icon: ReactNode };
export type Facet = { id: FacetId; name: string; choices: Choice[] };
/** What a session is, by each facet: several, for one that has the agents' under it too (its status). */
export type Facts = Readonly<Record<FacetId, readonly string[]>>;
/** What's picked: of each facet, any of these; none of one, whatever it is. */
type Filter = Readonly<Partial<Record<FacetId, readonly string[]>>>;
type Filters = Readonly<Partial<Record<SectionId, Filter>>>;

/** Each board's filters, by its key, as they were left since the app opened: back from a session, they're still on. */
let left: Readonly<Record<string, Filters>> = {};

/** A board's filters, one a section (docs/design.md, Filter). Only what `facets` still offers is on: a person or a group gone, so is its pick. */
export function useFilters(board: string, facets: Readonly<Record<SectionId, Facet[]>>) {
  const [all, setAll] = useState(left);
  useEffect(() => void (left = all), [all]);
  const set = (id: SectionId, next: Filter) => setAll((was) => ({ ...was, [board]: { ...was[board], [id]: next } }));
  const picksOf = (id: SectionId, facet: Facet) => facet.choices.filter((c) => all[board]?.[id]?.[facet.id]?.includes(c.key));
  return {
    /** Whether a section's filter leaves a session in. */
    keeps: (id: SectionId, facts: Facts) =>
      facets[id].every((facet) => {
        const picks = picksOf(id, facet);
        return picks.length === 0 || picks.some((c) => facts[facet.id].includes(c.key));
      }),
    clear: (id: SectionId) => set(id, {}),
    /** What a section's picker needs. */
    of: (id: SectionId) => ({
      facets: facets[id],
      picked: facets[id].flatMap((facet) => picksOf(id, facet)),
      onToggle: (facet: Facet, choice: Choice) => {
        const was = picksOf(id, facet).map((c) => c.key);
        set(id, { ...all[board]?.[id], [facet.id]: was.includes(choice.key) ? was.filter((k) => k !== choice.key) : [...was, choice.key] });
      },
      onClear: () => set(id, {}),
    }),
  };
}

interface PickerProps {
  /** The section's name: "Filter Sessions". */
  name: string;
  facets: Facet[];
  picked: Choice[];
  onToggle: (facet: Facet, choice: Choice) => void;
  onClear: () => void;
}

/**
 * A section's filter, at its heading's right end (the user's call, Dec 25: "put filters with a dropdown on the right hand side
 * that let the user filter each category by things like Status, Creator ... it should behave a bit like the nice label picker that
 * mathew introduced"): its button shows what's picked; clicked, every choice at once under it (Choices), modal as the group
 * picker is: a click outside only shuts it.
 */
export function FilterPicker({ name, ...choices }: PickerProps) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const [byKeys, setByKeys] = useState(false);
  const { picked } = choices;
  const shown = picked.slice(0, SHOWN);
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal>
      <Tip label="Filter">
        <Popover.Trigger asChild onPointerDown={() => setByKeys(false)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setByKeys(true)}>
          <button type="button" className="icon-button small heading-filter" aria-label={`Filter ${name}`} aria-description={picked.map((c) => c.name).join(", ")} data-on={picked.length > 0 || undefined}>
            {shown.map((c) => (
              <span key={c.key} className="filter-pick">{c.icon}</span>
            ))}
            {picked.length > SHOWN && <span className="filter-more">+{picked.length - SHOWN}</span>}
            <ListFilter size={14} />
          </button>
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        {/* Clicked open, the focus stays where it is, and isn't handed to the button as it shuts, whose tooltip it'd show. */}
        <Popover.Content className="menu" align="end" side="bottom" sideOffset={4} {...bounds} onOpenAutoFocus={(e) => e.preventDefault()} onCloseAutoFocus={(e) => byKeys || e.preventDefault()}>
          <Choices {...choices} focus={byKeys} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** How many picks its button shows, then how many more. */
const SHOWN = 4;

/**
 * Every choice, an icon button each, a line a facet, its name before them; one clicked is on or off at once, any number, the
 * picker still open. Under them, the name of the one pointed at (or come to by the keys), else of those that are on.
 */
function Choices({ facets, picked, onToggle, onClear, focus }: Omit<PickerProps, "name"> & { focus: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<string | null>(null);
  const buttons = () => [...(root.current?.querySelectorAll<HTMLButtonElement>("button[data-choice]") ?? [])];
  // Opened from the keys, one that's on has them, else the first; the arrows then go round.
  useEffect(() => {
    if (focus) (root.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ?? root.current?.querySelector<HTMLButtonElement>("button[data-choice]"))?.focus();
  }, [focus]);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = buttons().findIndex((b) => b === e.target);
    const to = from < 0 ? undefined : beside(buttons(), from, e.key);
    if (!to) return;
    e.preventDefault();
    to.focus();
  };
  return (
    <div ref={root} className="filter-picker" role="group" aria-label="Filter" onKeyDown={onKeyDown}>
      {facets.map((facet) => (
        <div key={facet.id} className="filter-facet" role="group" aria-label={facet.name}>
          <span className="filter-name">{facet.name}</span>
          <div className="filter-choices" data-facet={facet.id}>
            {facet.choices.map((choice) => {
              const on = picked.includes(choice);
              const point = { onPointerEnter: () => setAt(choice.name), onPointerLeave: () => setAt(null), onFocus: () => setAt(choice.name), onBlur: () => setAt(null) };
              return (
                <button key={choice.key} type="button" className={clsx("icon-button small group-look", on && "on")} aria-label={choice.name} aria-pressed={on} data-choice={choice.key} {...point} onClick={() => onToggle(facet, choice)}>
                  {choice.icon}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="menu-separator" role="separator" />
      <div className="filter-foot">
        <span className="label" data-none={(!at && picked.length === 0) || undefined}>{at ?? (picked.map((c) => c.name).join(", ") || "All")}</span>
        <button type="button" className="button ghost small" disabled={picked.length === 0} onClick={onClear}>
          Clear
        </button>
      </div>
    </div>
  );
}

/** The choice an arrow key goes to from one (`from`, its place): the one beside it, or the nearest on the line over or under it. */
function beside(all: HTMLButtonElement[], from: number, key: string): HTMLButtonElement | undefined {
  if (key === "ArrowRight") return all[from + 1];
  if (key === "ArrowLeft") return all[from - 1];
  const here = all[from]?.getBoundingClientRect();
  if (!here || (key !== "ArrowUp" && key !== "ArrowDown")) return undefined;
  const boxes = all.map((el) => ({ el, box: el.getBoundingClientRect() }));
  const past = boxes.filter(({ box }) => (key === "ArrowDown" ? box.top >= here.bottom : box.bottom <= here.top));
  const distance = ({ box }: (typeof boxes)[number]) => Math.abs(box.top - here.top) * 1000 + Math.abs(box.left - here.left);
  return past.sort((a, b) => distance(a) - distance(b))[0]?.el;
}
