import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import type { Bot, Trigger } from "../shared/types";
import { personKey, personName, type PersonSessions } from "./BoardSections";
import { scheduleText } from "./Schedule";
import { RowLine, type LineProps, type Row } from "./TaskRow";
import { Tip } from "./Tip";
import { Caret } from "./ui/Caret";

/** How many of someone's sessions their row opens out to, the last written to; their page has them all (the user's call, Dec 24: "expanded up to 5 items"). */
export const OPENS_TO = 5;

interface PersonRowProps {
  /** With all of their sessions, newest written to first. */
  person: PersonSessions;
  opened: boolean;
  onToggle: () => void;
  onOpen: () => void;
  /** A session's row. */
  draw: (row: Row) => ReactNode;
  /** The session gone to (useRevealing), if there is one: not among those under it, its own row flashes for it. */
  revealing: string | null;
}

/**
 * Someone on the board (docs/design.md, People and bots): a row as a session's is, their name and no face (the user's calls, Dec
 * 24: "the same kind of table that we had before", "no gradients or icons for people/bots"). Clicked, it opens out to the last
 * few of their sessions, further in; → at its right end opens their page ("they need to expand instead of gonig to a page", "the
 * right item should be a -> buton that goes to the page").
 */
export function PersonRow({ person, opened, onToggle, onOpen, draw, revealing }: PersonRowProps) {
  const { rows } = person;
  const name = personName(person);
  const shown = opened ? rows.slice(0, OPENS_TO) : [];
  const held = revealing && !shown.some((r) => r.key === revealing) && rows.some((r) => r.key === revealing);
  return (
    <>
      <div
        className="list-item person-row"
        role="button"
        tabIndex={0}
        aria-expanded={opened}
        data-key={personKey(person)}
        data-title={name}
        data-holds={held ? revealing : undefined}
        onClick={(e) => e.target instanceof Element && !e.target.closest("button") && onToggle()}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          onToggle();
        }}
      >
        <span className="person-caret">
          <Caret open={opened} />
        </span>
        <span className="task-title">
          <span className="label">{name}</span>
          <span className="task-about">{rows.length}</span>
        </span>
        <Tip label="Open page">
          <button type="button" className="row-button person-open" aria-label="Open page" aria-description={name} onClick={onOpen}>
            <ArrowRight size={14} />
          </button>
        </Tip>
      </div>
      {shown.length > 0 && (
        <div className="person-sessions">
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

/** What triggers a bot, in a few words: "Weekdays at 9:00 AM, Every 2 hours on the hour". */
const triggersText = (triggers: Trigger[]): string => triggers.map((t) => scheduleText(t.schedule)).join(", ") || "No triggers";

/**
 * A bot on the board: its session's row, by its own name, nothing to open out (the user's call, Dec 24: "bots should each appear
 * as a session not as an exapndable thing"); clicked, its page, what triggers it and that session on it. One that has never run
 * has its name and its triggers alone.
 */
export function BotRow({ bot, ...line }: { bot: Bot } & Omit<LineProps, "id" | "title" | "about">) {
  return <RowLine {...line} id={bot.id} data-holds={line.told?.row.key} title={bot.name} about={triggersText(bot.triggers)} />;
}
