import type { ReactNode } from "react";
import type { Bot, Trigger } from "../shared/types";
import { latestOf, personKey, personName, type PersonSessions } from "./BoardSections";
import { NameInput } from "./NameInput";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { scheduleText } from "./Schedule";
import { SeeMore, type DrawRow } from "./SessionRows";
import type { Row } from "./TaskRow";
import { Avatar, BotAvatar } from "./ui/Avatar";
import { NameIn } from "./ui/NameIn";

/** How many of its latest sessions a card shows; alone in its section, across the whole board, twice as many. */
const LATEST = 5;
export const cardRows = (cards: number): number => (cards === 1 ? 2 * LATEST : LATEST);

interface CardProps {
  /** What it's of: what its rows' places go by, and what Back flashes. */
  id: string;
  face: ReactNode;
  name: ReactNode;
  /** At its head's right end, over which its ⋯ shows while it's pointed at. */
  detail?: ReactNode;
  menu?: MenuEntry[];
  /** Its sessions, all of them, and those it shows. */
  rows: Row[];
  shown: Row[];
  draw: DrawRow;
  /** What it says with none. */
  empty: string;
  onOpen: () => void;
}

/**
 * Someone on the board, and what they're on (docs/design.md, Card): their face and name, which open their page, then their
 * latest sessions, each a session's row (TaskRow) with only the columns a card has room for (ui.css); with more, See all.
 */
function Card({ id, face, name, detail, menu, rows, shown, draw, empty, onOpen }: CardProps) {
  const head = (
    <div
      className="list-item card-head"
      role="button"
      tabIndex={0}
      data-key={id}
      // React passes its menus' clicks up to it, though they're not in it: only a click on it, not on a button or a field, opens it.
      onClick={(e) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button, input") && onOpen()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {face}
      {name}
      {rows.length > 0 && <span className="kanban-count">{rows.length}</span>}
      {detail && <span className="list-detail card-detail">{detail}</span>}
      {menu && (
        <span className="row-buttons card-more">
          <MoreMenu entries={menu} align="end" />
        </span>
      )}
    </div>
  );
  return (
    <article className="card" data-card={id}>
      {menu ? <RightClickMenu entries={menu}>{head}</RightClickMenu> : head}
      {shown.map((row) => draw(row, id))}
      {rows.length === 0 && <p className="empty card-empty">{empty}</p>}
      {rows.length > shown.length && <SeeMore label="See all" onClick={onOpen} />}
    </article>
  );
}

export function PersonCard({ person, count, must, draw, onOpen }: { person: PersonSessions; count: number; must: ReadonlySet<string>; draw: DrawRow; onOpen: () => void }) {
  const name = personName(person);
  return <Card id={personKey(person)} face={<Avatar name={name} />} name={<span className="label">{name}</span>} rows={person.rows} shown={latestOf(person.rows, count, must)} draw={draw} empty="No sessions yet" onOpen={onOpen} />;
}

/** What triggers a bot, in a few words: "Weekdays at 9:00 AM, #bugs". */
export const triggersText = (triggers: Trigger[]): string => triggers.map(triggerText).join(", ");
export function triggerText(trigger: Trigger): string {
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
  count: number;
  must: ReadonlySet<string>;
  draw: DrawRow;
  menu: MenuEntry[];
  renaming: boolean;
  onRenamed: (name: string | null) => void;
  onOpen: () => void;
}

export function BotCard({ bot, place, rows, count, must, draw, menu, renaming, onRenamed, onOpen }: BotCardProps) {
  const name = renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />;
  return <Card id={bot.id} face={<BotAvatar id={bot.id} />} name={name} detail={[place, triggersText(bot.triggers)].filter(Boolean).join(" · ")} menu={menu} rows={rows} shown={latestOf(rows, count, must)} draw={draw} empty="No sessions yet" onOpen={onOpen} />;
}
