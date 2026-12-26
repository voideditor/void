import { Plus } from "lucide-react";
import type { Project, RepoReviewer } from "../shared/types";
import { NameInput } from "./NameInput";
import { NameIn } from "./ui/NameIn";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { BoardSection } from "./BoardSections";
import { BotIcon as Robot } from "./stateIcons";
import { Tip } from "./Tip";
import { BotIcon, botColor } from "./ui/BotIcon";

/** Whether a project can have a PR review: a repository's, here (it reviews commits). */
export const takesReviews = (project: Project) => project.git && !project.needsSetup;

/** The projects a new PR review can go in, each an entry that starts its onboarding there. */
export type ReviewPlace = { label: string; id: string; run: () => void };
export const reviewPlaces = (projects: Project[], newReview: (projectId: string) => void): ReviewPlace[] =>
  projects.filter(takesReviews).map((p) => ({ label: p.name, id: p.id, run: () => newReview(p.id) }));

/** New ›'s PR review: its onboarding, in the board's project; on every project's board, in the one picked. */
export function newReviewEntry(places: ReviewPlace[]): MenuEntry[] {
  const [only] = places;
  if (!only) return [];
  const review = { label: "PR review", icon: <Robot size={14} /> };
  return [places.length === 1 ? { ...review, run: only.run } : { ...review, submenu: places }];
}

/**
 * PR Review's +, at its heading's right end (the user's call, Dec 22, tried: "the bot thing has a + icon which starts the
 * onboarding"): a new PR review's onboarding (NewReviewOnboard, drawn back into this as it's closed); on every project's
 * board, a menu of the projects it can go in first, where there are several.
 */
function NewReview({ places }: { places: ReviewPlace[] }) {
  const [only] = places;
  if (!only) return null;
  const label = "New PR review";
  if (places.length > 1) {
    return (
      <MoreMenu className="icon-button small heading-add new-review" label={label} entries={places}>
        <Plus size={14} />
      </MoreMenu>
    );
  }
  return (
    <Tip label={label}>
      <button type="button" className="icon-button small heading-add new-review" aria-label={label} onClick={only.run}>
        <Plus size={14} />
      </button>
    </Tip>
  );
}

/**
 * A board's PR Review (docs/design.md, PR Review; the user's call, Dec 26: "rename them Bot -> PR Review"): its projects' PR
 * reviewers, each reviewing every commit in a session here. Its heading as a section's, a + at its end that makes one
 * (`places`); each one's row its own robot, in its color, where a session's tag is, and its ⋯ (`menuOf`) where a session's is.
 * One, clicked, its page (BotPage).
 */
export function BoardReviews({ bots, places, placeOf, folded, onFold, renaming, setRenaming, actions }: {
  bots: RepoReviewer[];
  places: ReviewPlace[];
  /** Its project's name, on every project's board. */
  placeOf: (projectId: string) => string | null;
  folded: boolean;
  onFold: () => void;
  /** What's being renamed on the board (a session, or a PR review), by its ID or key, if anything is. */
  renaming: string | null;
  setRenaming: (key: string | null) => void;
  actions: { openReview: (bot: RepoReviewer) => void; removeReview: (bot: RepoReviewer) => void; renameReview: (id: string, name: string) => void };
}) {
  // A PR review's menu is shared by the ⋯ button and right-click.
  const menuOf = (bot: RepoReviewer): MenuEntry[] => [
    { label: "Rename", key: "r", run: () => setRenaming(bot.id) },
    "separator",
    { label: "Delete…", key: "d", danger: true, run: () => actions.removeReview(bot) },
  ];
  const renamed = (bot: RepoReviewer) => (name: string | null) => {
    setRenaming(null);
    if (name && name !== bot.name) actions.renameReview(bot.id, name);
  };
  return (
    <BoardSection id="reviews" name="PR Review" count={bots.length} folded={folded} onFold={onFold} tools={<NewReview places={places} />}>
      {bots.map((bot) => (
        <ReviewRow key={bot.id} bot={bot} color={botColor(bot.id, bots)} place={placeOf(bot.projectId)} menu={menuOf(bot)} renaming={renaming === bot.id} onRenamed={renamed(bot)} onOpen={() => actions.openReview(bot)} />
      ))}
    </BoardSection>
  );
}

/**
 * A PR review, a row as a session's is (its robot where a session's tag is, its name where its title is, renamed there as a
 * session's is): but no personal owner, and no status at its end. Its ⋯ shows where a session's time would be.
 */
function ReviewRow({ bot, color, place, menu, renaming, onRenamed, onOpen }: { bot: RepoReviewer; color: string | undefined; place: string | null; menu: MenuEntry[]; renaming: boolean; onRenamed: (name: string | null) => void; onOpen: () => void }) {
  const line = (
    <div
      className="list-item bot-row review-row"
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
      <span className="task-lead">
        <BotIcon color={color} />
      </span>
      <span className="task-title">
        {renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />}
        {place && <span className="task-place">{place}</span>}
      </span>
      <span className="task-time" />
      <span className="row-buttons task-more">
        <MoreMenu entries={menu} align="end" />
      </span>
    </div>
  );
  return <RightClickMenu entries={menu}>{line}</RightClickMenu>;
}
