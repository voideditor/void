import type { ReactNode } from "react";
import type { Bot, Trigger } from "../shared/types";
import { latestOf, personKey, personName, type PersonSessions } from "./BoardSections";
import { NameInput } from "./NameInput";
import { PullRequestIcon } from "./PullRequestIcon";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { scheduleText } from "./Schedule";
import { IconIn } from "./stateIcons";
import { RowTime, stateOf, type Row } from "./TaskRow";
import { Avatar, BotAvatar } from "./ui/Avatar";
import { NameIn } from "./ui/NameIn";

/** How many sessions every card has room for (its height: ui.css, .card), however many it shows. */
const LINES = 3;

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
  /** Those it must show, however old: gone to from the sidebar. */
  must: ReadonlySet<string>;
  onOpen: () => void;
}

/**
 * Someone on the board, and what they're on (docs/design.md, Card): their face and name, then their latest sessions, to read.
 * All of it is one button, to their page, where their sessions open (the user's call, Dec 24: "clicking anywhere on the card
 * brings us to just that user's page"); every card as tall ("not variable").
 */
function Card({ id, label, face, name, about, menu, rows, must, onOpen }: CardProps) {
  const card = (
    <div
      className="card"
      role="button"
      tabIndex={0}
      aria-label={`${label}, ${about}`}
      data-card={id}
      data-key={id}
      // React passes its menu's clicks up to it, though it's not in it: any click on it, but on its ⋯ or its name being typed, opens it.
      onClick={(e) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button, input") && onOpen()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <div className="card-head">
        {face}
        <div className="card-who">
          {name}
          <span className="card-about">{about}</span>
        </div>
        {menu && (
          <span className="row-buttons card-more">
            <MoreMenu entries={menu} align="end" />
          </span>
        )}
      </div>
      {latestOf(rows, LINES, must).map((row) => (
        <CardSession key={row.key} row={row} />
      ))}
    </div>
  );
  return menu ? <RightClickMenu entries={menu}>{card}</RightClickMenu> : card;
}

/**
 * One of their sessions: its title, bright while there's something to see, its newest pull request's icon, and at its right end
 * its state's dot or, with none, when it last changed.
 */
function CardSession({ row }: { row: Row }) {
  const { shows, icon } = stateOf(row, false);
  const made = row.history.find((e) => e.kind === "pr");
  return (
    <div className="card-session" data-key={row.key} data-title={row.title} data-status={row.group === "in_progress" ? row.status : row.group} data-live={shows ? "" : undefined} data-remote={row.kind === "remote" ? "" : undefined}>
      <NameIn id={row.key} className="label" text={row.title} />
      {row.place && <span className="card-place">{row.place}</span>}
      <span className="card-pr">{made && <PullRequestIcon pr={made.pr} />}</span>
      <IconIn className="card-state" shows={shows || "time"} icon={shows ? icon : <RowTime at={row.at} />} />
    </div>
  );
}

const sessionsText = (rows: Row[]): string => (rows.length === 1 ? "1 session" : `${rows.length} sessions`);

export function PersonCard({ person, must, onOpen }: { person: PersonSessions; must: ReadonlySet<string>; onOpen: () => void }) {
  const name = personName(person);
  return <Card id={personKey(person)} label={name} face={<Avatar name={name} large />} name={<span className="label">{name}</span>} about={sessionsText(person.rows)} rows={person.rows} must={must} onOpen={onOpen} />;
}

/** What triggers a bot, in a few words: "Weekdays at 9:00 AM, #bugs". */
const triggersText = (triggers: Trigger[]): string => triggers.map(triggerText).join(", ") || "No triggers";
function triggerText(trigger: Trigger): string {
  switch (trigger.kind) {
    case "schedule":
      return scheduleText(trigger.schedule);
    case "slack":
      return trigger.channel ? `#${trigger.channel}` : "Slack";
    case "webhook":
      return "Webhook";
  }
}

interface BotCardProps {
  bot: Bot;
  /** Its project's name, on every project's board. */
  place: string | null;
  rows: Row[];
  must: ReadonlySet<string>;
  menu: MenuEntry[];
  renaming: boolean;
  onRenamed: (name: string | null) => void;
  onOpen: () => void;
}

export function BotCard({ bot, place, rows, must, menu, renaming, onRenamed, onOpen }: BotCardProps) {
  const name = renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />;
  return <Card id={bot.id} label={bot.name} face={<BotAvatar id={bot.id} large />} name={name} about={[place, triggersText(bot.triggers)].filter(Boolean).join(" · ")} menu={menu} rows={rows} must={must} onOpen={onOpen} />;
}
