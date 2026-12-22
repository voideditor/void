import { Plus } from "lucide-react";
import type { Project, RepoReviewer } from "../shared/types";
import { NameInput } from "./NameInput";
import { NameIn } from "./ui/NameIn";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { botPriorityMenu } from "./priorityMenu";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { BoardSection } from "./BoardSections";
import { BotIcon as Robot } from "./stateIcons";
import { Tip } from "./Tip";
import { BotIcon, botColor } from "./ui/BotIcon";

/** Whether a project can have a review bot: a repository's, here (it reviews commits). */
export const takesBots = (project: Project) => project.git && !project.needsSetup;

/** The projects a new review bot can go in, each an entry that starts its onboarding there. */
export type BotPlace = { label: string; id: string; run: () => void };
export const botPlaces = (projects: Project[], newBot: (projectId: string) => void): BotPlace[] =>
  projects.filter(takesBots).map((p) => ({ label: p.name, id: p.id, run: () => newBot(p.id) }));

/** New ›'s Review bot: its onboarding, in the board's project; on every project's board, in the one picked. */
export function newBotEntry(places: BotPlace[]): MenuEntry[] {
  const [only] = places;
  if (!only) return [];
  const bot = { label: "Review bot", icon: <Robot size={14} /> };
  return [places.length === 1 ? { ...bot, run: only.run } : { ...bot, submenu: places }];
}

/**
 * Bots' +, at its heading's right end (the user's call, Dec 22, tried: "the bot thing has a + icon which starts the
 * onboarding"): a new review bot's onboarding (NewBotOnboard, drawn back into this as it's closed); on every project's
 * board, a menu of the projects it can go in first, where there are several.
 */
function NewBot({ places }: { places: BotPlace[] }) {
  const [only] = places;
  if (!only) return null;
  const label = "New review bot";
  if (places.length > 1) {
    return (
      <MoreMenu className="icon-button small new-bot" label={label} entries={places}>
        <Plus size={14} />
      </MoreMenu>
    );
  }
  return (
    <Tip label={label}>
      <button type="button" className="icon-button small new-bot" aria-label={label} onClick={only.run}>
        <Plus size={14} />
      </button>
    </Tip>
  );
}

/**
 * A board's Bots (docs/design.md, Bots): its projects' PR reviewers, each the team's (shared), reviewing every commit in a
 * task here. Its heading as a group's, its arrow over its rows' robots, a + at its end that makes one (`places`); each
 * bot's row its own robot, in its color, where a task's dot is, and its ⋯ (`menuOf`) where a task's is. A bot, clicked, its
 * page (BotPage).
 */
export function BoardBots({ bots, places, placeOf, folded, onFold, renaming, setRenaming, actions }: {
  bots: RepoReviewer[];
  places: BotPlace[];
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
    <BoardSection group="bots" name="Bots" count={bots.length} folded={folded} onFold={onFold} add={<NewBot places={places} />}>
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
