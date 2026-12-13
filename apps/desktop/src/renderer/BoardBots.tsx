import { Bot, Cloud, Laptop, Plus, Users } from "lucide-react";
import type { RepoReviewer } from "../shared/types";
import { Tip } from "./Tip";
import { Caret } from "./ui/Caret";

/**
 * A board's Bots (docs/design.md, Bots): its projects' PR reviewers, each the team's (shared), reviewing every commit on a
 * pull request here (`Laptop`) or in the cloud (`Cloud`). Its heading as a group's, `Bot` its icon, and + at its right, which
 * opens the box making a PR reviewer. A bot, clicked, its project's settings, where it's changed or removed.
 */
export function BoardBots({ bots, placeOf, folded, onFold, onAdd, onOpen }: {
  bots: RepoReviewer[];
  /** Its project's name, on every project's board. */
  placeOf: (projectId: string) => string | null;
  folded: boolean;
  onFold: () => void;
  onAdd: () => void;
  onOpen: (projectId: string) => void;
}) {
  return (
    <section className="kanban-group" data-group="bots">
      <div className="kanban-head">
        <button type="button" className="kanban-heading" aria-expanded={!folded} onClick={onFold}>
          <Caret open={!folded} />
          <Bot size={14} className="status-icon" data-status="bots" aria-hidden />
          <span className="label">Bots</span>
          <span className="kanban-count">{bots.length}</span>
        </button>
        <Tip label="New PR reviewer">
          <button type="button" className="row-button kanban-add" aria-label="New PR reviewer" onClick={onAdd}>
            <Plus size={14} />
          </button>
        </Tip>
      </div>
      {!folded && (
        <div className="kanban-rows">
          {bots.map((bot) => (
            <BotRow key={bot.id} bot={bot} place={placeOf(bot.projectId)} onOpen={() => onOpen(bot.projectId)} />
          ))}
        </div>
      )}
    </section>
  );
}

/** A bot, a row as a task's is (its name where a task's title is): shared, where a task says who sees it; where it runs beside that. */
function BotRow({ bot, place, onOpen }: { bot: RepoReviewer; place: string | null; onOpen: () => void }) {
  const local = bot.runs.kind === "local";
  const where = local ? "Local" : "Cloud";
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
      <span className="task-priority" />
      <span className="task-title">
        <span className="label">{bot.name}</span>
        {place && <span className="tag task-place">{place}</span>}
      </span>
      <span className="task-step" />
      <span className="task-share">
        <Tip label="Shared with team">
          <span className="task-share-icon" role="img" aria-label="Shared with team">
            <Users size={14} />
          </span>
        </Tip>
      </span>
      <span className="task-person">
        <Tip label={where}>
          <span className="task-share-icon bot-where" role="img" aria-label={where}>
            {local ? <Laptop size={14} /> : <Cloud size={14} />}
          </span>
        </Tip>
      </span>
      <span className="task-time" />
      <span className="task-actions" />
    </div>
  );
}
