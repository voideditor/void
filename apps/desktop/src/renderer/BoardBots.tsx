import type { RepoReviewer } from "../shared/types";
import { RowPeople } from "./RowPeople";
import { StateIcon } from "./stateIcons";
import { Caret } from "./ui/Caret";

/**
 * A board's Bots (docs/design.md, Bots): its projects' PR reviewers, each the team's (shared), reviewing every commit in a
 * task on this computer. Its heading as a group's, Bots' icon (StateIcon) on it, never on a bot's row (one's made in the
 * box, its Makes a PR reviewer). A bot, clicked, its page (BotPage).
 */
export function BoardBots({ bots, me, placeOf, folded, onFold, onOpen }: {
  bots: RepoReviewer[];
  /** Who made them: each was made here, by whoever's signed in (as a task's row says of its tasks). */
  me: string | null;
  /** Its project's name, on every project's board. */
  placeOf: (projectId: string) => string | null;
  folded: boolean;
  onFold: () => void;
  onOpen: (bot: RepoReviewer) => void;
}) {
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
            <BotRow key={bot.id} bot={bot} place={placeOf(bot.projectId)} me={me} onOpen={() => onOpen(bot)} />
          ))}
        </div>
      )}
    </section>
  );
}

/** A bot, a row in a task's columns (its name where a task's title is), shared and who made it where a task's are. */
function BotRow({ bot, place, me, onOpen }: { bot: RepoReviewer; place: string | null; me: string | null; onOpen: () => void }) {
  return (
    <div
      className="list-item bot-row"
      role="button"
      tabIndex={0}
      data-bot={bot.name}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <span className="task-state" />
      <span className="task-title">
        <span className="label">{bot.name}</span>
        {place && <span className="task-place">{place}</span>}
      </span>
      <span className="task-prs" />
      <span className="task-lines" />
      <span className="task-priority" />
      <RowPeople shared person={me} />
      <span className="task-time" />
      <span className="task-actions" />
    </div>
  );
}
