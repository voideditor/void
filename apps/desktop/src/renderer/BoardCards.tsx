import type { ReactNode } from "react";
import type { Bot, Trigger } from "../shared/types";
import { personKey, personName, type PersonSessions } from "./BoardSections";
import { NameInput } from "./NameInput";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { scheduleText } from "./Schedule";
import { RowState, type Row } from "./TaskRow";
import { NameIn } from "./ui/NameIn";

interface CardProps {
  /** What it's of: what Back flashes. */
  id: string;
  /** Whose it is, as it's read out. */
  label: string;
  name: ReactNode;
  /** After its name: what a bot's session is up to. */
  state?: ReactNode;
  /** Under its name. */
  about: string;
  menu?: MenuEntry[];
  /** The session of theirs that's gone to: it has no row here, so their card flashes for it. */
  holds: string | undefined;
  onOpen: () => void;
}

/**
 * Someone on the board (docs/design.md, Card): their name and a line under it, no face, color or icon, and none of their sessions
 * (the user's calls, Dec 24: "no gradients or icons for people/bots", "showing that is unnecessary"). All of it is one button, to
 * their page ("clicking anywhere on the card brings us to just that user's page").
 */
function Card({ id, label, name, state, about, menu, holds, onOpen }: CardProps) {
  const card = (
    <div
      className="card"
      role="button"
      tabIndex={0}
      aria-label={`${label}, ${about}`}
      data-key={id}
      data-title={label}
      data-holds={holds}
      // React passes its menu's clicks up to it, though it's not in it: any click on it, but on its ⋯ or its name being typed, opens it.
      onClick={(e) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button, input") && onOpen()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <div className="card-who">
        <span className="card-name">
          {name}
          {state}
        </span>
        <span className="card-about">{about}</span>
      </div>
      {menu && (
        <span className="row-buttons card-more">
          <MoreMenu entries={menu} align="end" />
        </span>
      )}
    </div>
  );
  return menu ? <RightClickMenu entries={menu}>{card}</RightClickMenu> : card;
}

/** A person's: how many sessions they have, nothing of what those are up to (the user's call, Dec 24: "remoev the status indicators from people cards"). */
export function PersonCard({ person, revealing, onOpen }: { person: PersonSessions; revealing: string | null; onOpen: () => void }) {
  const { rows } = person;
  const name = personName(person);
  const holds = rows.find((r) => r.key === revealing)?.key;
  return <Card id={personKey(person)} label={name} name={<span className="label">{name}</span>} about={rows.length === 1 ? "1 session" : `${rows.length} sessions`} holds={holds} onOpen={onOpen} />;
}

/** What triggers a bot, in a few words: "Weekdays at 9:00 AM, Every 2 hours on the hour". */
const triggersText = (triggers: Trigger[]): string => triggers.map((t) => scheduleText(t.schedule)).join(", ") || "No triggers";

interface BotCardProps {
  bot: Bot;
  /** Its session's row, once it has one. */
  session: Row | undefined;
  /** Its project's name, on every project's board. */
  place: string | null;
  menu: MenuEntry[];
  renaming: boolean;
  onRenamed: (name: string | null) => void;
  onOpen: () => void;
}

/** A bot's: what triggers it, and its session's dot, how you see from the board that it waits on you. */
export function BotCard({ bot, session, place, renaming, onRenamed, ...card }: BotCardProps) {
  const name = renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />;
  return <Card {...card} id={bot.id} label={bot.name} name={name} state={session && <RowState row={session} className="card-state" />} about={[place, triggersText(bot.triggers)].filter(Boolean).join(" · ")} holds={session?.key} />;
}
