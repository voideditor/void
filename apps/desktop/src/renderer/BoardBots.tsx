import type { RepoReviewer } from "../shared/types";
import { NameInput } from "./NameInput";
import { NameIn } from "./ui/NameIn";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { botPriorityMenu } from "./priorityMenu";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { BoardSection } from "./BoardSections";
import { BotIcon, botColor } from "./ui/BotIcon";

/**
 * A board's Bots (docs/design.md, Bots): its projects' PR reviewers, each the team's (shared), reviewing every commit in a
 * task here. Its heading as a group's, its arrow over its rows' robots (one's made in the box, its Makes a Review bot); each
 * bot's row its own robot, in its color, where a task's dot is, and its ⋯ (`menuOf`) where a task's is. A bot, clicked, its
 * page (BotPage).
 */
export function BoardBots({ bots, placeOf, folded, onFold, renaming, setRenaming, actions }: {
  bots: RepoReviewer[];
  /** Its project's name, on every project's board. */
  placeOf: (projectId: string) => string | null;
  folded: boolean;
  onFold: () => void;
  /** What's being renamed on the board (a task, or a bot), by its ID or key, if anything is. */
  renaming: string | null;
  setRenaming: (key: string | null) => void;
  actions: { openBot: (bot: RepoReviewer) => void; removeBot: (bot: RepoReviewer) => void; renameBot: (id: string, name: string) => void };
}) {
  // A bot's menu is shared by the ⋯ button and right-click.
  const menuOf = (bot: RepoReviewer): MenuEntry[] => [
    { label: "Priority", submenu: botPriorityMenu(bot) },
    "separator",
    { label: "Rename", key: "r", run: () => setRenaming(bot.id) },
    "separator",
    { label: "Delete…", key: "d", danger: true, run: () => actions.removeBot(bot) },
  ];
  const renamed = (bot: RepoReviewer) => (name: string | null) => {
    setRenaming(null);
    if (name && name !== bot.name) actions.renameBot(bot.id, name);
  };
  return (
    <BoardSection group="bots" name="Bots" count={bots.length} folded={folded} onFold={onFold}>
      <div className="kanban-rows">
        {bots.map((bot) => (
          <BotRow key={bot.id} bot={bot} color={botColor(bot.id, bots)} place={placeOf(bot.projectId)} menu={menuOf(bot)} renaming={renaming === bot.id} onRenamed={renamed(bot)} onOpen={() => actions.openBot(bot)} />
        ))}
      </div>
    </BoardSection>
  );
}

/**
 * A bot, a row as a task's is (its robot where a task's dot is, its name where its title is, renamed there as a task's is):
 * its priority in the same column, but no personal owner. Its ⋯ shows where a task's time would be.
 */
function BotRow({ bot, color, place, menu, renaming, onRenamed, onOpen }: { bot: RepoReviewer; color: string | undefined; place: string | null; menu: MenuEntry[]; renaming: boolean; onRenamed: (name: string | null) => void; onOpen: () => void }) {
  const line = (
    <div
      className="list-item bot-row"
      role="button"
      aria-description="Shared with team"
      tabIndex={0}
      data-key={bot.id}
      data-bot={bot.name}
      // React passes its menus' clicks up to it, though they're not in it: only a click on it, not on a button, opens it.
      onClick={(e) => !renaming && e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button") && onOpen()}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <span className="task-state">
        <BotIcon color={color} />
      </span>
      <span className="task-title">
        {renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />}
        {place && <span className="task-place">{place}</span>}
      </span>
      <span className="task-priority">
        {bot.priority && (
          <MoreMenu entries={botPriorityMenu(bot)} label={`Priority: ${PRIORITY_LABEL[bot.priority]}`} className="row-button">
            <PriorityIcon priority={bot.priority} />
          </MoreMenu>
        )}
      </span>
      <span className="task-time" />
      <span className="row-buttons task-more">
        <MoreMenu entries={menu} align="end" />
      </span>
    </div>
  );
  return <RightClickMenu entries={menu}>{line}</RightClickMenu>;
}
