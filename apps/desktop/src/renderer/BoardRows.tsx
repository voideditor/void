import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import type { Bot, Trigger } from "../shared/types";
import { personKey, personName, type PersonSessions } from "./BoardSections";
import { NameInput } from "./NameInput";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { scheduleText } from "./Schedule";
import { IconIn } from "./stateIcons";
import { stateOf, type Row } from "./TaskRow";
import { Tip } from "./Tip";
import { Caret } from "./ui/Caret";
import { NameIn } from "./ui/NameIn";

/** How many of someone's sessions their row opens out to, the last written to; their page has them all (the user's call, Dec 24: "expanded up to 5 items"). */
export const OPENS_TO = 5;

interface WhoseProps {
  /** Whose it is: what Back flashes. */
  id: string;
  /** Their name, as it's read out. */
  label: string;
  name: ReactNode;
  /** After it: how many sessions they have, or what triggers it. */
  about: ReactNode;
  /** Its project's name, on every project's board. */
  place?: string | null;
  menu?: MenuEntry[];
  /** What its sessions are up to, while they're not shown under it: a bot's. */
  mark?: ReturnType<typeof stateOf> | null;
  /** All of their sessions, newest written to first. */
  rows: Row[];
  opened: boolean;
  onToggle: () => void;
  onOpen: () => void;
  /** A session's row. */
  draw: (row: Row) => ReactNode;
  /** The session gone to (useRevealing), if there is one: not among those under it, its own row flashes for it. */
  revealing: string | null;
}

/**
 * Someone on the board (docs/design.md, People and bots): a person or a bot, a row as a session's is, their name and no face
 * (the user's calls, Dec 24: "the same kind of table that we had before", "no gradients or icons for people/bots"). Clicked, it
 * opens out to the last few of their sessions, further in; → at its right end opens their page ("they need to expand instead of
 * gonig to a page", "the right item should be a -> buton that goes to the page").
 */
function WhoseRow({ id, label, name, about, place, menu, mark, rows, opened, onToggle, onOpen, draw, revealing }: WhoseProps) {
  const shown = opened ? rows.slice(0, OPENS_TO) : [];
  const held = revealing && !shown.some((r) => r.key === revealing) && rows.some((r) => r.key === revealing);
  // A bot that has never run has nothing to open out to: its page, where what it'll start with is written.
  const opens = rows.length > 0;
  const press = opens ? onToggle : onOpen;
  const line = (
    <div
      className="list-item whose-row"
      role="button"
      tabIndex={0}
      aria-expanded={opens ? opened : undefined}
      data-key={id}
      data-title={label}
      data-holds={held ? revealing : undefined}
      // React passes its menu's clicks up to it, though it's not in it: any click on it, but on its buttons or its name being typed.
      onClick={(e) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button, input") && press()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        press();
      }}
    >
      {opens && (
        <span className="task-lead">
          <Caret open={opened} />
        </span>
      )}
      <span className="task-title">
        {name}
        <span className="whose-about">{about}</span>
        {place && <span className="task-place">{place}</span>}
      </span>
      {mark && <IconIn className="task-state" {...mark} />}
      {menu && (
        <span className="row-buttons task-more">
          <MoreMenu entries={menu} align="end" />
        </span>
      )}
      <Tip label="Open page">
        <button type="button" className="row-button whose-open" aria-label="Open page" aria-description={label} onClick={onOpen}>
          <ArrowRight size={14} />
        </button>
      </Tip>
    </div>
  );
  return (
    <>
      {menu ? <RightClickMenu entries={menu}>{line}</RightClickMenu> : line}
      {shown.length > 0 && (
        <div className="whose-sessions">
          {shown.map(draw)}
          {rows.length > shown.length && (
            <button type="button" className="list-item kanban-more" onClick={onOpen}>
              <span className="label">See more</span>
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      )}
    </>
  );
}

type Shared = Pick<WhoseProps, "opened" | "onToggle" | "onOpen" | "draw" | "revealing">;

export function PersonRow({ person, ...shared }: { person: PersonSessions } & Shared) {
  const name = personName(person);
  return <WhoseRow {...shared} id={personKey(person)} label={name} name={<span className="label">{name}</span>} about={person.rows.length} rows={person.rows} />;
}

/** What triggers a bot, in a few words: "Weekdays at 9:00 AM, Every 2 hours on the hour". */
const triggersText = (triggers: Trigger[]): string => triggers.map((t) => scheduleText(t.schedule)).join(", ") || "No triggers";

/** What a bot's row says of its session while that's not shown, the most pressing first. */
const PRESSING = ["asking", "interrupted", "new", "running"];

function markOf(rows: Row[]): ReturnType<typeof stateOf> {
  const states = rows.map((row) => stateOf(row, false));
  return PRESSING.flatMap((shows) => states.find((s) => s.shows === shows) ?? [])[0] ?? { shows: "", icon: null };
}

interface BotRowProps extends Shared {
  bot: Bot;
  rows: Row[];
  place: string | null;
  menu: MenuEntry[];
  renaming: boolean;
  onRenamed: (name: string | null) => void;
}

export function BotRow({ bot, renaming, onRenamed, ...shared }: BotRowProps) {
  const name = renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />;
  return <WhoseRow {...shared} id={bot.id} label={bot.name} name={name} about={!renaming && triggersText(bot.triggers)} mark={shared.opened ? null : markOf(shared.rows)} />;
}
