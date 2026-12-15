import { Play } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import type { Priority, PullRequestSummary, Recurring, RemoteTask, Thread } from "../shared/types";
import type { Drag } from "./boardOrder";
import { readChangesOf } from "./changesFirst";
import type { GroupId, Status } from "./boardStatus";
import { NameInput } from "./NameInput";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { priorityMenu } from "./priorityMenu";
import { PullRequestIcon } from "./PullRequestIcon";
import { readPr, startTask } from "./queries";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { RowPeople } from "./RowPeople";
import { ActivityDot, type Activity } from "./stateIcons";
import { Tip } from "./Tip";
import { NameIn } from "./ui/NameIn";

/** A pull request a task made (its branch's, its earlier branches', its agents'), as its row lists it. */
export type RowPr = Pick<PullRequestSummary, "number" | "title" | "url" | "state" | "isDraft">;

/**
 * A task of this computer's (its swarm manager's chat, which it opens), or one shared with the team from elsewhere (only to
 * read). `status`, its own; `group`, where it shows (groupOf; Archived, archived). `shared` null: a task never shared.
 * `unread`: its agents finished since it was last shown. `prs`: its pull requests, newest first.
 */
export type Row = { key: string; title: string; group: GroupId; status: Status; repeats: Recurring | null; at: number; since: number; person: string | null; shared: boolean | null; priority: Priority | undefined; rank: string | null; place: string | null; unread: boolean; prs: RowPr[] } & (
  | { kind: "local"; chat: Thread; worktreePath: string | null }
  | { kind: "remote"; task: RemoteTask }
);

export function since(at: number): string {
  const seconds = Math.max(0, (Date.now() - at) / 1000);
  const units: [string, number][] = [["y", 365 * 86400], ["w", 7 * 86400], ["d", 86400], ["h", 3600], ["m", 60]];
  for (const [unit, size] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  return "now";
}

interface TaskRowProps {
  row: Row;
  menu: MenuEntry[] | null;
  renaming: boolean;
  /** Picked (⌘ or ⇧ clicked), to drag with others. */
  selected: boolean;
  /** What drags it. */
  drag?: Drag;
  onRenamed: (title: string | null) => void;
  /** Clicked (`e`, maybe with ⌘ or ⇧), or Enter. */
  onOpen: (e?: MouseEvent) => void;
  /** One of its pull requests, opened beside its chat. */
  onOpenPr: (url: string) => void;
  /** Its lines not committed (+N −M), its agents' branches' too. */
  lines: ReactNode;
}

/**
 * As Linear's: its state's icon under its heading's (the same icon, In progress's dot saying what its agents are doing),
 * its title where its heading's name is, taking the room; then its pull requests, as far right as the rest lets them; its lines not committed,
 * its priority, who sees it and who made it, when it last changed, and its ⋯.
 */
export function TaskRow({ row, menu, renaming, selected, drag, onRenamed, onOpen, onOpenPr, lines }: TaskRowProps) {
  const line = (
    <div
      {...drag?.listeners}
      ref={drag?.setActivatorNodeRef}
      className="list-item task-row"
      role="button"
      tabIndex={0}
      data-title={row.title}
      data-key={row.key}
      // Its state, as a check reads it (its group's, or in progress its own) and how often it repeats: neither said on it.
      data-status={row.group === "in_progress" ? row.status : row.group}
      data-every={row.repeats?.every}
      data-remote={row.kind === "remote" ? "" : undefined}
      data-selected={selected || undefined}
      // Anywhere on it but its buttons opens it (React passes its menus' clicks up to it, though they're not in it).
      onClick={(e) => !renaming && e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button") && onOpen(e)}
      // Its changes read as it's reached: opened, its page shows with them beside it at once.
      onPointerEnter={() => row.kind === "local" && readChangesOf(row.chat.projectId, row.worktreePath)}
      onFocus={() => row.kind === "local" && readChangesOf(row.chat.projectId, row.worktreePath)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <RowState row={row} />
      <span className="task-title">
        {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <NameIn id={row.key} className="label" text={row.title} />}
        {/* On every project's board, its project's name, at its column's right end, so every row's line up there. */}
        {row.place && <span className="task-place">{row.place}</span>}
      </span>
      <RowPrs prs={row.prs} projectId={row.kind === "local" ? row.chat.projectId : null} onOpen={onOpenPr} />
      <span className="task-lines">{lines}</span>
      <RowPriority row={row} />
      <RowPeople shared={row.shared} person={row.person} />
      <span className="task-time">{since(row.at)}</span>
      <span className="task-actions">
        <span className="row-buttons">{menu && <MoreMenu entries={menu} />}</span>
      </span>
    </div>
  );
  return menu ? <RightClickMenu entries={menu}>{line}</RightClickMenu> : line;
}

/** A started task's activity, by the dot in its icon: its agents at work, one asking you, or done since you last looked. */
function activityOf(row: Row): Activity | null {
  if (row.status === "working") return "running";
  if (row.status === "needs_you") return "asking";
  return row.unread ? "new" : null;
}

/**
 * Its dot, what its agents are doing (ActivityDot), and nothing more: its group's icon is its heading's alone. A task not
 * started (Backlog, Todo) has Run there on hover, which starts it.
 */
function RowState({ row }: { row: Row }) {
  const dot = <ActivityDot activity={activityOf(row)} />;
  if (row.kind === "local" && (row.group === "backlog" || row.group === "todo")) {
    const { chat } = row;
    return (
      <span className="task-state">
        {dot}
        <Tip label="Run">
          <button type="button" className="row-button task-run" aria-label="Run" onClick={() => startTask(chat)}>
            <Play size={14} />
          </button>
        </Tip>
      </span>
    );
  }
  return <span className="task-state">{dot}</span>;
}

/** Its pull requests: one, See PR, which opens it; more, See PRs, a menu of them, newest first; either with the newest's icon. */
function RowPrs({ prs, projectId, onOpen }: { prs: RowPr[]; projectId: string | null; onOpen: (url: string) => void }) {
  const [newest] = prs;
  if (!newest) return <span className="task-prs" />;
  const many = prs.length > 1;
  // Each read as it's reached: opened, its tab shows it whole.
  const read = (url: string) => () => readPr(url, projectId);
  const button = (
    <button type="button" className="row-button row-pr" onPointerEnter={many ? undefined : read(newest.url)} onFocus={many ? undefined : read(newest.url)} onClick={many ? undefined : () => onOpen(newest.url)}>
      <PullRequestIcon pr={newest} />
      <span className="label">{many ? "See PRs" : "See PR"}</span>
    </button>
  );
  const entries: MenuEntry[] = prs.map((pr) => ({ label: `#${pr.number} ${pr.title}`, icon: <PullRequestIcon pr={pr} />, read: read(pr.url), run: () => onOpen(pr.url) }));
  return <span className="task-prs">{many ? <Dropdown entries={entries} trigger={button} align="end" /> : button}</span>;
}

/** Its priority, once it has one: a button its menu opens from (none on a task shared from elsewhere: it's not its to set). */
function RowPriority({ row }: { row: Row }) {
  return (
    <span className="task-priority">
      {row.kind === "local" && row.priority && (
        <MoreMenu entries={priorityMenu(row.chat)} label={`Priority: ${PRIORITY_LABEL[row.priority]}`} className="row-button">
          <PriorityIcon priority={row.priority} />
        </MoreMenu>
      )}
    </span>
  );
}
