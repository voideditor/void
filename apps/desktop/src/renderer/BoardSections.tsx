import { useEffect, useState, type ReactNode } from "react";
import type { AppState, Bot, ThreadInfo } from "../shared/types";
import { useRevealing } from "./moved";
import { keepOpen, keptOpen, ownsRow } from "./openProjects";
import type { Row } from "./TaskRow";
import { Caret } from "./ui/Caret";

export type Person = NonNullable<ThreadInfo["creator"]>;
/** A person's sessions, newest written to first; `own`, yours (with no account, no person). */
export type PersonSessions = { person: Person | null; own: boolean; rows: Row[] };

/** Yours, as a page's address has it: your account can sign in or out while it's shown. */
export const ME = "me";
export const personKey = ({ person, own }: PersonSessions): string => (own ? ME : (person?.id ?? ""));
/** A person as their row and page name them. */
export const personName = ({ person }: PersonSessions): string => person?.name ?? "You";

/** Whose page `personId`'s is, by name: yours, or a teammate's while they've something shared; null once they haven't. */
export function nameOf(state: AppState, personId: string): string | null {
  if (personId === ME) return state.cloud.me?.name ?? "You";
  return state.remoteTasks.find((t) => t.creatorId === personId)?.creatorName ?? state.threads.find((t) => t.creator?.id === personId)?.creator?.name ?? null;
}

/** The bot whose session a row is; none for a person's, or once its bot's deleted (it's its maker's then). */
export const botOf = (state: AppState, row: Row): Bot | undefined => (row.kind === "local" && row.chat.botId ? state.bots.find((b) => b.id === row.chat.botId) : undefined);

/** People's sessions (no bot's), each person's together: yours first, then teammates A–Z. Names can coincide; one person can use several computers. */
export function byPerson(state: AppState, rows: Row[]): PersonSessions[] {
  const mine: PersonSessions = { person: state.cloud.me, own: true, rows: [] };
  const others = new Map<string, PersonSessions & { person: Person }>();
  for (const row of rows) {
    if (botOf(state, row)) continue;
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
  const people: PersonSessions[] = [...others.values()].sort(({ person: a }, { person: b }) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  if (mine.rows.length) people.unshift(mine);
  return people;
}

/** The board's sections, top to bottom (the user's spec, Dec 24): each folds. */
export type SectionId = "people" | "bots";

/** Where something is on a board: its section, and for a session, whose row it's under. */
export type Place = { section: SectionId; under?: string };

const OPENED = "board-opened-rows";

/** What's shown of a board: its sections, folded or not, and the people and bots opened out, kept as they're left (on every board alike). */
export function useOpened() {
  const [folded, setFolded] = useState<ReadonlySet<SectionId>>(() => new Set());
  const [opened, setOpened] = useState(() => keptOpen(OPENED));
  useEffect(() => keepOpen(OPENED, opened), [opened]);
  const without = <T,>(all: ReadonlySet<T>, one: T) => new Set([...all].filter((a) => a !== one));
  const toggled = <T,>(all: ReadonlySet<T>, one: T) => (all.has(one) ? without(all, one) : new Set([...all, one]));
  return {
    folded,
    opened,
    fold: (id: SectionId) => setFolded((was) => toggled(was, id)),
    toggle: (id: string) => setOpened((was) => toggled(was, id)),
    /** Something shown where it is: its section, and whose row it's under, opened. */
    show: ({ section, under }: Place) => {
      setFolded((was) => (was.has(section) ? without(was, section) : was));
      if (under) setOpened((was) => (was.has(under) ? was : new Set([...was, under])));
    },
  };
}

/** What's gone to on the board (View on board, Back), by its key, till it's shown, what it's in opened first (`show`). */
export function useGoneTo(show: (key: string) => void): string | null {
  const revealing = useRevealing();
  const [last, setLast] = useState<string | null>(null);
  if (revealing !== last) {
    setLast(revealing);
    if (revealing) show(revealing);
  }
  return revealing;
}

/**
 * Something added to the board, what it's in opened so it shows there (the user's call, Dec 17: "if something gets added to a
 * category ... it should always do this"): a bot, a person, a session of yours or a bot's. Not as a board's first drawn, or
 * another's shown in its place (`scope`), nor for a teammate's (synced in as the app opens).
 */
export function useOpenAdded(scope: string, items: readonly (Place & { key: string; synced: boolean })[], show: (place: Place) => void): void {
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
