import { ArrowUp, History, LoaderCircle } from "lucide-react";
import { useContext, type MouseEvent, type ReactNode } from "react";
import type { TaskRowState, TaskStatus } from "../shared/kanban";
import type { Priority, Project, PullRequestSummary, Recurring, RemoteTask, Thread } from "../shared/types";
import type { Drag } from "./boardOrder";
import { readChangesOf } from "./changesFirst";
import type { Statuses } from "./Kanban";
import { LineCounts } from "./LineCounts";
import { linesOf } from "./taskTabs";
import { NameInput } from "./NameInput";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { priorityMenu } from "./priorityMenu";
import { PullRequestIcon } from "./PullRequestIcon";
import { readPr, useReadMenu } from "./queries";
import { OpeningRemote, readRemote } from "./remoteReads";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { RowPerson, RowShare } from "./RowPeople";
import { ActivityDot, InterruptedIcon, StateIcon, type Activity } from "./stateIcons";
import { useNow } from "./clock";
import { NameIn } from "./ui/NameIn";

/** A pull request a task made (its branch's, its earlier branches', its agents'), as its row lists it. */
export type RowPr = Pick<PullRequestSummary, "number" | "title" | "url" | "state" | "isDraft">;

/** What was done with a task's work, as its row's history lists it: a push, or a pull request (opened, or merged since). */
export type RowEvent = { kind: "push"; at: number } | { kind: "pr"; at: number; pr: RowPr };

/**
 * A local task opens its main chat unless a chat needs attention or was interrupted. A remote task opens the shared view.
 * `status` is the live activity. `rowState` determines its status icon. `shared` null: a task never shared.
 * Only local tasks track unread replies. `history`: its pushes and pull requests, newest first.
 */
export type Row = { key: string; title: string; rowState: TaskRowState; status: TaskStatus; repeats: Recurring | null; at: number; since: number; person: string | null; shared: boolean | null; priority: Priority | undefined; rank: string | null; place: string | null; history: RowEvent[] } & (
  | { kind: "local"; chat: Thread; worktreePath: string | null; attentionId: string | undefined; interruptedId: string | undefined; unread: boolean }
  | { kind: "remote"; task: RemoteTask }
);

/**
 * A task's history, newest first: its worktree's and its agents' branches' pull requests (its earlier branches' too), each once,
 * when it was merged (else opened); with none, their pushes.
 */
export function historyOf(projects: Project[], statuses: Statuses, task: string): RowEvent[] {
  const paths = [task, ...projects.flatMap((p) => p.worktrees).filter((w) => w.task === task).map((w) => w.path)];
  const pushes = paths.flatMap((path) => (statuses[path]?.pushes ?? []).map((at): RowEvent => ({ kind: "push", at })));
  const all = paths.flatMap((path) => statuses[path]?.prs ?? []);
  const prs = all.filter((pr, i) => all.findIndex((other) => other.url === pr.url) === i).map((pr): RowEvent => ({ kind: "pr", at: pr.mergedAt || pr.createdAt, pr }));
  // Once it has a pull request (open or merged), those alone: its pushes say no more.
  return [...(prs.length > 0 ? [] : pushes), ...prs].sort((a, b) => b.at - a.at);
}

/** A teammate's task's pull request, as the team's cloud has it: open, or merged once its task's done (when, its task's last change). */
export const remoteHistory = (task: RemoteTask): RowEvent[] =>
  task.prNumber && task.prUrl ? [{ kind: "pr", at: task.updatedAt, pr: { number: task.prNumber, title: task.title, url: task.prUrl, state: task.status === "done" ? "MERGED" : "OPEN", isDraft: false } }] : [];

/**
 * A started task's lines (+N −M), each worktree's as its tab counts them (what it hasn't committed yet): the Main agent's,
 * or its agents' added up, whichever's more.
 */
export function linesOfRow(row: Row, projects: Project[], statuses: Statuses): ReactNode {
  if (row.kind !== "local" || !row.worktreePath) return null;
  const task = row.worktreePath;
  const own = linesOf(statuses[task]);
  const agents = projects
    .flatMap((p) => p.worktrees)
    .filter((w) => w.task === task)
    .reduce((all, w) => {
      const lines = linesOf(statuses[w.path]);
      return { added: all.added + lines.added, removed: all.removed + lines.removed };
    }, { added: 0, removed: 0 });
  return <LineCounts lines={agents.added + agents.removed > own.added + own.removed ? agents : own} />;
}

export function since(at: number, now = Date.now()): string {
  const seconds = Math.max(0, (now - at) / 1000);
  const units: [string, number][] = [["y", 365 * 86400], ["w", 7 * 86400], ["d", 86400], ["h", 3600], ["m", 60]];
  for (const [unit, size] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  return "now";
}

interface TaskRowProps {
  row: Row;
  menu: MenuEntry[];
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
  /** Its Changes, beside its chat: what a push in its history pushed. */
  onOpenChanges: () => void;
  /** Its lines not committed (+N −M), its agents' branches' too. */
  lines: ReactNode;
}

/**
 * A task's dot under the section caret, its title under its heading's name,
 * its uncommitted lines and who sees it (Just me) right after. Line counts end at the same edge with or without history.
 * Then its pull requests, priority, who made it and when it last changed. The ⋯ covers the time on hover, leaving Just me
 * visible. No Run (the user's call, Dec 18).
 */
export function TaskRow({ row, menu, renaming, selected, drag, onRenamed, onOpen, onOpenPr, onOpenChanges, lines }: TaskRowProps) {
  const read = () => row.kind === "local" ? readChangesOf(row.chat.projectId, row.worktreePath) : readRemote(row.task);
  const line = (
    <div
      {...drag?.listeners}
      ref={drag?.setActivatorNodeRef}
      className="list-item task-row"
      role="button"
      aria-description={row.shared ? "Shared with team" : undefined}
      tabIndex={0}
      data-title={row.title}
      data-key={row.key}
      // Expose the row's status and schedule independently of its position.
      data-status={row.rowState === "in_progress" ? row.status : row.rowState}
      data-every={row.repeats?.every}
      data-remote={row.kind === "remote" ? "" : undefined}
      data-selected={selected || undefined}
      // Anywhere on it but its buttons opens it (React passes its menus' clicks up to it, though they're not in it).
      onClick={(e) => !renaming && e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button") && onOpen(e)}
      onPointerEnter={read}
      onFocus={read}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      {/* Where its status goes, as a sidebar row's (RowState). */}
      <span className="task-state">
        <RowState row={row} />
      </span>
      <span className="task-title">
        {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <NameIn id={row.key} className="label" text={row.title} />}
        {lines}
        <RowShare shared={row.shared} />
        {/* On every project's board, its project's name, at its column's right end, so every row's line up there. */}
        {row.place && <span className="task-place">{row.place}</span>}
      </span>
      <span className="task-history">
        <RowHistory row={row} onOpen={onOpenPr} onChanges={onOpenChanges} />
      </span>
      <RowPriority row={row} />
      <RowPerson person={row.person} />
      <RowTime at={row.at} />
      <span className="row-buttons task-more">
        <MoreMenu entries={menu} align="end" />
      </span>
    </div>
  );
  return <RightClickMenu entries={menu}>{line}</RightClickMenu>;
}

/**
 * Where a task's status goes, on its board row and its sidebar row alike: In progress, its dot alone (what its agents are
 * doing); Done and Canceled, their icon alone (the user's call, Dec 18: "done and canceled shouldnt show status dot just the
 * icon"); else (Backlog, Todo, Repeats) its status icon, its dot over it while there's something to see. A teammate's
 * request waiting on it shows on any task, its dot alone, without moving its row.
 */
export function RowState({ row }: { row: Row }) {
  if (useContext(OpeningRemote) === row.key && row.kind === "remote") return <LoaderCircle className="spin" size={14} aria-label="Opening session" />;
  if (row.kind === "local" && row.interruptedId && !row.attentionId) return <InterruptedIcon />;
  if (row.rowState === "in_progress" || (row.kind === "local" && row.attentionId)) return <ActivityDot activity={activityOf(row)} />;
  const iconOnly = row.rowState === "done" || row.rowState === "canceled";
  return <StateIcon state={row.rowState} activity={iconOnly ? null : activityOf(row)} />;
}

/** A started task's activity, by the dot in its icon: its agents at work, one asking you, or done since you last looked. */
function activityOf(row: Row): Activity | null {
  if (row.status === "working") return "running";
  if (row.status === "needs_you") return "asking";
  return row.kind === "local" && row.unread ? "new" : null;
}

/** When it last changed ("now", "5m"), drawn again as the clock ticks: it never stays "now" while nothing else changes. */
function RowTime({ at }: { at: number }) {
  const now = useNow();
  return <span className="task-time">{since(at, now)}</span>;
}

/** A push's icon (the green button's), or a pull request's in its state's color. */
const EventIcon = ({ event }: { event: RowEvent }) => (event.kind === "push" ? <ArrowUp size={14} className="push-icon" /> : <PullRequestIcon pr={event.pr} />);

/**
 * Its history, once it has one: its newest's icon alone (a clock's, not the green button's, after a push), no tooltip (its
 * name, "See history", for screen readers); a menu of its pushes ("Pushed", opening its Changes) and its pull requests (`#N`
 * and its title, each opening it), newest first, how long ago at their right.
 */
function RowHistory({ row, onOpen, onChanges }: { row: Row; onOpen: (url: string) => void; onChanges: () => void }) {
  const { menu, entry, loading } = useReadMenu();
  const { history } = row;
  const [newest] = history;
  if (!newest) return null;
  const entries: MenuEntry[] = history.map((event) => {
    if (event.kind === "push") return { id: `push ${event.at}`, label: "Pushed", icon: <EventIcon event={event} />, detail: since(event.at), run: onChanges };
    const { url, number, title } = event.pr;
    const show = () => onOpen(url);
    const pick = row.kind === "remote" ? { run: show } : entry(url, () => readPr(url, row.chat.projectId), show);
    const icon = loading === url ? <LoaderCircle size={14} className="spin" aria-label="Loading" /> : <EventIcon event={event} />;
    return { id: url, label: `#${number} ${title}`, icon, detail: since(event.at), ...pick };
  });
  const button = (
    <button type="button" className="row-button row-pr" aria-label="See history">
      {newest.kind === "push" ? <History size={14} className="history-icon" /> : <EventIcon event={newest} />}
    </button>
  );
  return <Dropdown entries={entries} {...menu} trigger={button} align="end" />;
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
