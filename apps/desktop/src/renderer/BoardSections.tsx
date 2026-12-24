import { useState, type ReactNode } from "react";
import type { AppState, Bot, ThreadInfo } from "../shared/types";
import { useRevealing } from "./moved";
import { ownsRow } from "./openProjects";
import type { Row } from "./TaskRow";
import { Caret } from "./ui/Caret";

export type Person = NonNullable<ThreadInfo["creator"]>;
/** A person's sessions, newest written to first; `own`, yours (with no account, no person). */
export type PersonSessions = { person: Person | null; own: boolean; rows: Row[] };

/** Yours, as a page's address has it: your account can sign in or out while it's shown. */
export const ME = "me";
export const personKey = ({ person, own }: PersonSessions): string => (own ? ME : (person?.id ?? ""));
/** A person as their card and page name them. */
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

/**
 * A card's rows: its latest `count`, in their order. Any waiting on someone, or that must show (`must`: one gone to), are among
 * them though they're older, so a card never hides what needs someone.
 */
export function latestOf(rows: Row[], count: number, must: ReadonlySet<string>): Row[] {
  if (rows.length <= count) return rows;
  // The one last gone to before any other, so it's always there to flash.
  const gone = [...must].reverse().flatMap((key) => rows.find((r) => r.key === key) ?? []);
  const first = [...new Set([...gone, ...rows.filter((r) => r.status === "needs_you")])].slice(0, count);
  const kept = new Set([...first, ...rows.filter((r) => !first.includes(r)).slice(0, count - first.length)]);
  return rows.filter((r) => kept.has(r));
}

/** The board's sections, top to bottom (the user's spec, Dec 24): each folds. */
export type SectionId = "reviewers" | "people" | "bots" | "pinned";

/**
 * The rows gone to (View on board, Back) since the board was shown: each stays on its card, so it doesn't leave as its flash
 * ends. Its section's opened if it's folded (`unfold`, with the row's key).
 */
export function useGoneTo(unfold: (key: string) => void): ReadonlySet<string> {
  const revealing = useRevealing();
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  if (revealing && !gone.has(revealing)) {
    setGone(new Set([...gone, revealing]));
    unfold(revealing);
  }
  return gone;
}

/**
 * A folded section something's added to, opened so it shows there (the user's call, Dec 17: "if something gets added to a
 * category ... it should always do this"): a session or a bot new on the board, a session pinned. Not as a board's first
 * drawn, or another's shown in its place (`scope`), nor for a teammate's session first seen (synced in as the app opens).
 */
export function useOpenAdded(scope: string, items: readonly { key: string; section: SectionId; synced: boolean }[], open: (section: SectionId) => void): void {
  const keys = new Set(items.map((i) => i.key));
  const [seen, setSeen] = useState({ scope, keys });
  if (seen.scope === scope && seen.keys.size === keys.size && items.every((i) => seen.keys.has(i.key))) return;
  setSeen({ scope, keys });
  if (seen.scope !== scope) return;
  for (const item of items) if (!item.synced && !seen.keys.has(item.key)) open(item.section);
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
