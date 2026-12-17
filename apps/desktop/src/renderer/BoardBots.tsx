import { Cloud, Laptop } from "lucide-react";
import type { RepoReviewer } from "../shared/types";
import { RowPeople } from "./RowPeople";
import { StateIcon } from "./stateIcons";
import { Tip } from "./Tip";
import { BotIcon, botColor } from "./ui/BotIcon";
import { Caret } from "./ui/Caret";

/**
 * A board's Bots (docs/design.md, Bots): its projects' PR reviewers, each the team's (shared), reviewing every commit in a
 * task here (`Laptop`) or every pull request in the cloud (`Cloud`). Its heading as a group's, Bots' icon (StateIcon) on it
 * (one's made in the box, its Makes a PR reviewer); each bot's row its own robot, in its color, where a task's dot is. A
 * bot, clicked, its page (BotPage).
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
            <BotRow key={bot.id} bot={bot} color={botColor(bot.id, bots)} place={placeOf(bot.projectId)} me={me} onOpen={() => onOpen(bot)} />
          ))}
        </div>
      )}
    </section>
  );
}

/** A bot, a row as a task's is (its robot where a task's status is, its name where its title is): where it runs where a task's priority is; then shared and who made it, where a task's are. */
function BotRow({ bot, color, place, me, onOpen }: { bot: RepoReviewer; color: string | undefined; place: string | null; me: string | null; onOpen: () => void }) {
  const local = bot.runs.kind === "local";
  // What it does, not a command (docs/design.md, Tooltip): Runs locally, as Andrew's has it.
  const where = local ? "Runs locally" : "Runs in cloud";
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
      <span className="task-state">
        <BotIcon color={color} />
      </span>
      <span className="task-title">
        <span className="label">{bot.name}</span>
        {place && <span className="task-place">{place}</span>}
      </span>
      <span className="task-prs" />
      <span className="task-lines" />
      <span className="task-priority">
        <Tip label={where}>
          <span className="task-share-icon bot-where" role="img" aria-label={where}>
            {local ? <Laptop size={14} /> : <Cloud size={14} />}
          </span>
        </Tip>
      </span>
      <RowPeople shared person={me} />
      <span className="task-time" />
    </div>
  );
}
