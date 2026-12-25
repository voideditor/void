import type { ReactNode } from "react";
import type { Bot } from "../shared/types";
import { RowGroup, type Relabel } from "./GroupMenu";
import { NameInput } from "./NameInput";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { ActivityDot, BotIcon } from "./stateIcons";
import { RowState, RowTime, type Row } from "./TaskRow";
import { NameIn } from "./ui/NameIn";

interface BotRowProps {
  bot: Bot;
  /** Its session's row, once it has one; what that shows, too: its lines, its pushes and pull requests, and its group, changed from its tag. */
  session: Row | undefined;
  lines?: ReactNode;
  history?: ReactNode;
  relabel?: Relabel | undefined;
  /** Its project's name, on every project's board. */
  place: string | null;
  menu: MenuEntry[];
  renaming: boolean;
  onRenamed: (name: string | null) => void;
  onOpen: () => void;
}

/**
 * A bot on the board (docs/design.md, The board): its session's row, but for its robot before its name (the user's calls, Dec 25:
 * "for bots put the status in the left like everything else"; "bot rows should be able to display tags changes etc, appear
 * basically like a session"): its dot, its group's tag, lines, pull requests, and when it was last sent a message, a run's too. Its dot's idle, and it has
 * none of the rest, till it has a session. Clicked, that.
 */
export function BotRow({ bot, session, lines, history, relabel, place, menu, renaming, onRenamed, onOpen }: BotRowProps) {
  const line = (
    <div
      className="list-item bot-row"
      role="button"
      tabIndex={0}
      data-key={bot.id}
      data-title={bot.name}
      data-holds={session?.key}
      // React passes its menu's clicks up to it, though they're not in it: only a click on it, not on a button, opens it.
      onClick={(e) => !renaming && e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button") && onOpen()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {session ? <RowState row={session} className="task-state" /> : <span className="task-state"><ActivityDot activity={null} /></span>}
      <span className="task-title">
        <BotIcon size={14} className="bot-icon" aria-hidden />
        {renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />}
        <RowGroup label={session?.label} relabel={renaming ? undefined : relabel} />
        {lines}
        {place && <span className="task-place">{place}</span>}
      </span>
      {session && (
        <>
          <span className="task-history">{history}</span>
          <RowTime at={session.at} />
        </>
      )}
      <span className="row-buttons task-more">
        <MoreMenu entries={menu} align="end" />
      </span>
    </div>
  );
  return <RightClickMenu entries={menu}>{line}</RightClickMenu>;
}
