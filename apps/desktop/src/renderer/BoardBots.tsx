import type { Bot } from "../shared/types";
import { NameInput } from "./NameInput";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { ActivityDot, BotIcon } from "./stateIcons";
import { RowState, type Row } from "./TaskRow";
import { NameIn } from "./ui/NameIn";

interface BotRowProps {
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

/**
 * A bot on the board (docs/design.md, The board): a row as a session's is, its robot where a session's dot is and its name where
 * a title is, as they were (the user's call, Dec 25: "Bots should get their old visuals like before"); after its name, its
 * session's dot, idle till it has one. Its ⋯ is where a session's is. Clicked, its session.
 */
export function BotRow({ bot, session, place, menu, renaming, onRenamed, onOpen }: BotRowProps) {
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
      <span className="task-state">
        <BotIcon size={14} className="bot-icon" aria-hidden />
      </span>
      <span className="task-title">
        {renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />}
        {session ? <RowState row={session} className="bot-state" /> : <span className="bot-state"><ActivityDot activity={null} /></span>}
        {place && <span className="task-place">{place}</span>}
      </span>
      <span className="row-buttons task-more">
        <MoreMenu entries={menu} align="end" />
      </span>
    </div>
  );
  return <RightClickMenu entries={menu}>{line}</RightClickMenu>;
}
