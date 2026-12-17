import { ArrowUp, History, Play } from "lucide-react";
import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { Priority, PullRequestSummary, Recurring, RemoteTask, Thread } from "../shared/types";
import type { Drag } from "./boardOrder";
import { readChangesOf } from "./changesFirst";
import type { GroupId, Status } from "./boardStatus";
import { NameInput } from "./NameInput";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { priorityMenu } from "./priorityMenu";
import { PullRequestIcon } from "./PullRequestIcon";
import { readPr, startTask, whenPrRead } from "./queries";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { RowPeople } from "./RowPeople";
import { ActivityDot, type Activity } from "./stateIcons";
import { useNow } from "./clock";
import { Tip } from "./Tip";
import { NameIn } from "./ui/NameIn";

/** A pull request a task made (its branch's, its earlier branches', its agents'), as its row lists it. */
export type RowPr = Pick<PullRequestSummary, "number" | "title" | "url" | "state" | "isDraft">;

/** What was done with a task's work, as its row's history lists it: a push, or a pull request (opened, or merged since). */
export type RowEvent = { kind: "push"; at: number } | { kind: "pr"; at: number; pr: RowPr };

/**
 * A task of this computer's (its swarm manager's chat, which it opens), or one shared with the team from elsewhere (only to
 * read). `status`, its own; `group`, where it shows (groupOf; Archived, archived). `shared` null: a task never shared.
 * `unread`: its agents finished since it was last shown. `history`: its pushes and pull requests, newest first.
 */
export type Row = { key: string; title: string; group: GroupId; status: Status; repeats: Recurring | null; at: number; since: number; person: string | null; shared: boolean | null; priority: Priority | undefined; rank: string | null; place: string | null; unread: boolean; history: RowEvent[] } & (
  | { kind: "local"; chat: Thread; worktreePath: string | null }
  | { kind: "remote"; task: RemoteTask }
);

export function since(at: number, now = Date.now()): string {
  const seconds = Math.max(0, (now - at) / 1000);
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
  /** The task its board's beside, in the board panel: marked as a row shown is. */
  current?: boolean;
  /** What drags it. */
  drag?: Drag;
  onRenamed: (title: string | null) => void;
  /** Clicked (`e`, maybe with ⌘ or ⇧), or Enter. */
  onOpen: (e?: MouseEvent) => void;
  /** One of its pull requests, opened beside its chat. */
  onOpenPr: (url: string) => void;
  /** Its Changes, beside its chat: what a push in its history pushed. */
  onOpenChanges: () => void;
  /** Its lines not committed (+N −M), its agents' branches' too. */
  lines: ReactNode;
}

/**
 * As Linear's: its state's dot under its heading's icon (what its agents are doing), its ⋯ there in its place while it's
 * pointed at; its title where its heading's name is, taking the room (over the cells after it with nothing in them), Run
 * right after it on one not started; then its pull requests, as far right as the rest lets them; its lines not committed,
 * its priority, who sees it and who made it, and when it last changed.
 */
export function TaskRow({ row, menu, renaming, selected, current = false, drag, onRenamed, onOpen, onOpenPr, onOpenChanges, lines }: TaskRowProps) {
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
      data-current={current || undefined}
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
      <span className="task-state">
        <ActivityDot activity={activityOf(row)} />
        {/* At the row's left, so its menu lines up with its left edge. */}
        {menu && (
          <span className="row-buttons">
            <MoreMenu entries={menu} align="start" />
          </span>
        )}
      </span>
      <span className="task-title">
        {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <NameIn id={row.key} className="label" text={row.title} />}
        {!renaming && <RunButton row={row} />}
        {/* On every project's board, its project's name, at its column's right end, so every row's line up there. */}
        {row.place && <span className="task-place">{row.place}</span>}
      </span>
      <RowHistory row={row} onOpen={onOpenPr} onChanges={onOpenChanges} />
      <span className="task-lines">{lines}</span>
      <RowPriority row={row} />
      <RowPeople shared={row.shared} person={row.person} />
      <RowTime at={row.at} />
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

/** When it last changed ("now", "5m"), drawn again as the clock ticks: it never stays "now" while nothing else changes. */
function RowTime({ at }: { at: number }) {
  const now = useNow();
  return <span className="task-time">{since(at, now)}</span>;
}

/** A task not started (Backlog, Todo): Run, right after its title while it's pointed at, which starts it. */
function RunButton({ row }: { row: Row }) {
  if (row.kind !== "local" || (row.group !== "backlog" && row.group !== "todo")) return null;
  const { chat } = row;
  return (
    <Tip label="Run">
      <button type="button" className="row-button task-run" aria-label="Run" onClick={() => startTask(chat)}>
        <Play size={14} />
      </button>
    </Tip>
  );
}

/** A push's icon (the green button's), or a pull request's in its state's color. */
const EventIcon = ({ event }: { event: RowEvent }) => (event.kind === "push" ? <ArrowUp size={14} className="push-icon" /> : <PullRequestIcon pr={event.pr} />);

/**
 * Its history, once it has one: See history, with its newest's icon (a clock's, not the green button's, after a push), a
 * menu of its pushes ("Pushed", opening its Changes) and its pull requests (`#N` and its title, each opening it, read as
 * it's reached so it opens whole), newest first, how long ago at their right.
 */
function RowHistory({ row, onOpen, onChanges }: { row: Row; onOpen: (url: string) => void; onChanges: () => void }) {
  const [open, setOpen] = useState(false);
  const pending = useRef<string | null>(null);
  const { history } = row;
  const [newest] = history;
  if (!newest) return <span className="task-prs" />;
  const change = (next: boolean) => {
    pending.current = null;
    setOpen(next);
  };
  // Keep the menu over the board until the PR opens, so the row under the pointer never flashes in between.
  const pick = (url: string) => {
    if (row.kind === "remote") return onOpen(url);
    pending.current = url;
    whenPrRead(url, row.chat.projectId, () => {
      if (pending.current !== url) return;
      change(false);
      onOpen(url);
    });
  };
  const entries: MenuEntry[] = history.map((event) =>
    event.kind === "push"
      ? { id: `push ${event.at}`, label: "Pushed", icon: <EventIcon event={event} />, detail: since(event.at), run: onChanges }
      : { id: event.pr.url, label: `#${event.pr.number} ${event.pr.title}`, icon: <EventIcon event={event} />, detail: since(event.at), keep: row.kind === "local", read: () => row.kind === "local" && readPr(event.pr.url, row.chat.projectId), run: () => pick(event.pr.url) },
  );
  const button = (
    <button type="button" className="row-button row-pr">
      {newest.kind === "push" ? <History size={14} className="history-icon" /> : <EventIcon event={newest} />}
      <span className="label">See history</span>
    </button>
  );
  return (
    <span className="task-prs">
      <Dropdown entries={entries} open={open} onOpenChange={change} trigger={button} align="end" />
    </span>
  );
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
