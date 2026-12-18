import type { RepoReviewer } from "../shared/types";
import { NameInput } from "./NameInput";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { botPriorityMenu } from "./priorityMenu";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { RowPeople } from "./RowPeople";
import { BotIcon, botColor } from "./ui/BotIcon";
import { Caret } from "./ui/Caret";
import { StateIcon } from "./stateIcons";

/**
 * A board's Bots (docs/design.md, Bots): its projects' PR reviewers, each the team's (shared), reviewing every commit in a
 * task here. Its heading as a group's, Bots' icon (StateIcon) on it, over its rows' robots (one's made in the box, its Makes a Review bot); each
 * bot's row its own robot, in its color, where a task's dot is, and its ⋯ (`menuOf`) where a task's is. A bot, clicked, its
 * page (BotPage).
 */
export function BoardBots({ bots, me, placeOf, folded, onFold, renaming, setRenaming, actions }: {
  bots: RepoReviewer[];
  /** Who made them: each was made here, by whoever's signed in (as a task's row says of its tasks). */
  me: string | null;
  /** Its project's name, on every project's board. */
  placeOf: (projectId: string) => string | null;
  folded: boolean;
  onFold: () => void;
  /** What's being renamed on the board (a task, or a bot), by its ID or key, if anything is. */
  renaming: string | null;
  setRenaming: (key: string | null) => void;
  actions: { openBot: (bot: RepoReviewer) => void; removeBot: (bot: RepoReviewer) => void; renameBot: (id: string, name: string) => void };
}) {
  // A bot's ⋯ (and right-click), as a task's in no worktree, but for Status and Repeats, a task's alone.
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
    <section className="kanban-group" data-group="bots">
      <button type="button" className="kanban-heading" aria-expanded={!folded} onClick={onFold}>
        <Caret open={!folded} />
        <StateIcon state="bots" />
        <span className="label">Bots</span>
        <span className="kanban-count">{bots.length}</span>
      </button>
      {!folded && (
        <div className="kanban-rows">
          {bots.map((bot) => (
            <BotRow key={bot.id} bot={bot} color={botColor(bot.id, bots)} place={placeOf(bot.projectId)} me={me} menu={menuOf(bot)} renaming={renaming === bot.id} onRenamed={renamed(bot)} onOpen={() => actions.openBot(bot)} />
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * A bot, a row as a task's is (its robot where a task's dot is, its name where its title is, renamed there as a task's is):
 * its priority where a task's is, once it has one; then shared and who made it, where a task's are; its ⋯ at its right end
 * while it's pointed at, as a task's is (over its last cell), its right-click the same. Anywhere on it but its buttons opens it.
 */
function BotRow({ bot, color, place, me, menu, renaming, onRenamed, onOpen }: { bot: RepoReviewer; color: string | undefined; place: string | null; me: string | null; menu: MenuEntry[]; renaming: boolean; onRenamed: (name: string | null) => void; onOpen: () => void }) {
  const line = (
    <div
      className="list-item bot-row"
      role="button"
      tabIndex={0}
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
        {renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <span className="label">Bot: {bot.name}</span>}
        {place && <span className="task-place">{place}</span>}
      </span>
      <span className="task-prs" />
      <span className="task-lines" />
      <span className="task-priority">
        {bot.priority && (
          <MoreMenu entries={botPriorityMenu(bot)} label={`Priority: ${PRIORITY_LABEL[bot.priority]}`} className="row-button">
            <PriorityIcon priority={bot.priority} />
          </MoreMenu>
        )}
      </span>
      <RowPeople shared person={me} />
      <span className="task-time" />
      {/* At the row's right end, over its last cell while it's pointed at, as a task's (TaskRow). */}
      <span className="row-buttons task-more">
        <MoreMenu entries={menu} align="end" />
      </span>
    </div>
  );
  return <RightClickMenu entries={menu}>{line}</RightClickMenu>;
}
