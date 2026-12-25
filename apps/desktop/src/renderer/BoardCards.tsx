import type { ReactNode } from "react";
import type { Bot } from "../shared/types";
import { personKey, personName, type SessionGroup } from "./BoardSections";
import { NameInput } from "./NameInput";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { ActivityDot } from "./stateIcons";
import { RowState, type Row } from "./TaskRow";
import { NameIn } from "./ui/NameIn";

interface CardProps {
  id: string;
  /** Whose it is, as it's read out. */
  label: string;
  name: ReactNode;
  /** After its name: what a bot's session is up to. */
  state?: ReactNode;
  menu?: MenuEntry[];
  picked: boolean;
  onPick: () => void;
}

/**
 * Someone on the board (docs/design.md, Card): their name alone, no face, color or icon, nothing under it (the user's calls, Dec
 * 24 and 25: "no gradients or icons for people/bots", "remove the subtext from the cards"). All of it is one button, that picks
 * them or lets them go: the board's list has the sessions of those picked ("no page for each person/bot, just all below").
 */
function Card({ id, label, name, state, menu, picked, onPick }: CardProps) {
  const card = (
    <div
      className="card"
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={picked}
      data-key={id}
      data-title={label}
      // React passes its menu's clicks up to it, though it's not in it: any click on it, but on its ⋯ or its name being typed.
      onClick={(e) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button, input") && onPick()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onPick();
      }}
    >
      <span className="card-name">
        {name}
        {state}
      </span>
      {menu && (
        <span className="row-buttons card-more">
          <MoreMenu entries={menu} align="end" />
        </span>
      )}
    </div>
  );
  return menu ? <RightClickMenu entries={menu}>{card}</RightClickMenu> : card;
}

/** A person's: nothing of what their sessions are up to (the user's call, Dec 24: "remoev the status indicators from people cards"). */
export function PersonCard({ person, ...pick }: { person: SessionGroup } & Pick<CardProps, "picked" | "onPick">) {
  const name = personName(person);
  return <Card {...pick} id={personKey(person)} label={name} name={<span className="label">{name}</span>} />;
}

interface BotCardProps extends Pick<CardProps, "picked" | "onPick"> {
  bot: Bot;
  /** Its session's row, once it has one. */
  session: Row | undefined;
  menu: MenuEntry[];
  renaming: boolean;
  onRenamed: (name: string | null) => void;
}

/** A bot's: its session's dot after its name, how you see from the board that it waits on you; idle till it has one. */
export function BotCard({ bot, session, renaming, onRenamed, ...card }: BotCardProps) {
  const name = renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />;
  const state = session ? <RowState row={session} className="card-state" /> : <span className="card-state"><ActivityDot activity={null} /></span>;
  return <Card {...card} id={bot.id} label={bot.name} name={name} state={state} />;
}
