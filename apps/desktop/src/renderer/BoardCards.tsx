import type { ReactNode } from "react";
import type { Bot, Trigger } from "../shared/types";
import { personKey, personName, type PersonSessions } from "./BoardSections";
import { NameInput } from "./NameInput";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { scheduleText } from "./Schedule";
import { IconIn } from "./stateIcons";
import { stateOf, type Row } from "./TaskRow";
import { Avatar, BotAvatar } from "./ui/Avatar";
import { NameIn } from "./ui/NameIn";

interface CardProps {
  /** What it's of: what Back flashes. */
  id: string;
  /** Whose it is, as it's read out. */
  label: string;
  face: ReactNode;
  name: ReactNode;
  /** Under its name. */
  about: string;
  menu?: MenuEntry[];
  /** Its sessions, all of them. */
  rows: Row[];
  /** What its sessions are up to (markOf): a bot's. */
  mark?: ReturnType<typeof stateOf>;
  /** The session gone to (useRevealing), if there is one: a card of its own flashes for it. */
  revealing: string | null;
  onOpen: () => void;
}

/** What a bot's card says of its sessions, the most pressing first. */
const PRESSING = ["asking", "interrupted", "new", "running"];

/** What its sessions are up to, in one mark: one asking you, one a quit cut off, one done since you last looked, or one at work. */
function markOf(rows: Row[]): ReturnType<typeof stateOf> {
  const states = rows.map((row) => stateOf(row, false));
  return PRESSING.flatMap((shows) => states.find((s) => s.shows === shows) ?? [])[0] ?? { shows: "", icon: null };
}

/**
 * Someone on the board (docs/design.md, Card): their face, their name and a line under it, none of their sessions (the user's
 * call, Dec 24: "showing that is unnecessary"); a bot's, what those are up to, in one mark, not a person's (his call, Dec 24:
 * "remoev the status indicators from people cards"). All of it is one button, to their page ("clicking anywhere on the card
 * brings us to just that user's page").
 */
function Card({ id, label, face, name, about, menu, rows, mark, revealing, onOpen }: CardProps) {
  const card = (
    <div
      className="card"
      role="button"
      tabIndex={0}
      aria-label={`${label}, ${about}`}
      data-card={id}
      data-key={id}
      data-holds={revealing && rows.some((r) => r.key === revealing) ? revealing : undefined}
      // React passes its menu's clicks up to it, though it's not in it: any click on it, but on its ⋯ or its name being typed, opens it.
      onClick={(e) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button, input") && onOpen()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {face}
      <div className="card-who">
        {name}
        <span className="card-about">{about}</span>
      </div>
      {mark && <IconIn className="card-state" {...mark} />}
      {menu && (
        <span className="row-buttons card-more">
          <MoreMenu entries={menu} align="end" />
        </span>
      )}
    </div>
  );
  return menu ? <RightClickMenu entries={menu}>{card}</RightClickMenu> : card;
}

const sessionsText = (rows: Row[]): string => (rows.length === 1 ? "1 session" : `${rows.length} sessions`);

export function PersonCard({ person, revealing, onOpen }: { person: PersonSessions } & Pick<CardProps, "revealing" | "onOpen">) {
  const name = personName(person);
  return <Card id={personKey(person)} label={name} face={<Avatar name={name} large />} name={<span className="label">{name}</span>} about={sessionsText(person.rows)} rows={person.rows} revealing={revealing} onOpen={onOpen} />;
}

/** What triggers a bot, in a few words: "Weekdays at 9:00 AM, Every 2 hours on the hour". */
const triggersText = (triggers: Trigger[]): string => triggers.map((t) => scheduleText(t.schedule)).join(", ") || "No triggers";

interface BotCardProps extends Pick<CardProps, "rows" | "revealing" | "onOpen"> {
  bot: Bot;
  /** Its project's name, on every project's board. */
  place: string | null;
  menu: MenuEntry[];
  renaming: boolean;
  onRenamed: (name: string | null) => void;
}

export function BotCard({ bot, place, rows, revealing, menu, renaming, onRenamed, onOpen }: BotCardProps) {
  const name = renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />;
  return <Card id={bot.id} label={bot.name} face={<BotAvatar id={bot.id} large />} name={name} about={[place, triggersText(bot.triggers)].filter(Boolean).join(" · ")} menu={menu} rows={rows} mark={markOf(rows)} revealing={revealing} onOpen={onOpen} />;
}
