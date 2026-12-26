import type { ReactNode } from "react";
import type { Bot } from "../shared/types";
import { RowGroup, type Relabel } from "./GroupMenu";
import { NameInput } from "./NameInput";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { BotIcon } from "./stateIcons";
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
 * A bot on the board (docs/design.md, The board): its session's row, but for its robot before its name ("bot rows should be able
 * to display tags changes etc, appear basically like a session", Dec 25): its group's tag where every row's is, its name, lines,
 * pull requests, when it was last sent a message (a run's too), and its dot at its right end, as every status is (the user's
 * call, Dec 26: "make it so status dots always go on the right side in sidebar,projectboard,tabs etc"). Till it has a session,
 * none of the rest, its dot's place blank. Clicked, that.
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
      <RowGroup label={session?.label} relabel={relabel} className="task-lead" />
      <span className="task-title">
        <BotIcon size={14} className="bot-icon" aria-hidden />
        {renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />}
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
      {session ? <RowState row={session} className="task-state" /> : <span className="task-state" />}
    </div>
  );
  return <RightClickMenu entries={menu}>{line}</RightClickMenu>;
}
