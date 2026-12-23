import { useQueries } from "@tanstack/react-query";
import { createLucideIcon, LoaderCircle } from "lucide-react";
import { useContext, type MouseEvent, type ReactNode } from "react";
import { boardGroupName, type BoardGroup, type TaskStatus } from "../shared/kanban";
import type { AppState, Priority, Project, PullRequestSummary, Recurring, RemoteTask, ThreadInfo } from "../shared/types";
import type { Drag } from "./boardOrder";
import { statusMenu } from "./boardStatus";
import { readChangesOf } from "./changesFirst";
import { readAhead } from "./chatMessages";
import type { Statuses } from "./Kanban";
import { LineCounts } from "./LineCounts";
import { linesOf } from "./taskTabs";
import { NameInput } from "./NameInput";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { priorityMenu } from "./priorityMenu";
import { PullRequestIcon } from "./PullRequestIcon";
import { prsQuery, readPr, useReadMenu } from "./queries";
import { OpeningRemote, readRemote } from "./remoteReads";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { RowPerson } from "./RowPeople";
import { ActivityDot, InterruptedIcon, StateIcon, type Activity } from "./stateIcons";
import { useNow } from "./clock";
import { NameIn } from "./ui/NameIn";

/** A pull request a task made (its branch's, its earlier branches', its agents'), as its row lists it. */
export type RowPr = Pick<PullRequestSummary, "number" | "title" | "url" | "state" | "isDraft">;

/** What was done with a task's work, as its row's history lists it: a push, or a pull request (opened, or merged or closed since). */
export type RowEvent = { kind: "push"; at: number } | { kind: "pr"; at: number; pr: RowPr };

/** When a pull request was last moved on: merged, closed, else opened. */
const prAt = (pr: Pick<PullRequestSummary, "state" | "createdAt" | "mergedAt" | "closedAt">) => pr.mergedAt || (pr.state === "CLOSED" ? pr.closedAt : 0) || pr.createdAt;

/**
 * A local task opens its main chat unless a chat needs attention or was interrupted. A remote task opens the shared view.
 * `status`, its own; `group`, where it shows (boardGroupOf). `shared` null: a task never shared.
 * `unread`: its agents finished since it was last shown. `history`: its pushes and pull requests, newest first.
 */
export type Row = { key: string; title: string; group: BoardGroup; status: TaskStatus; repeats: Recurring | null; at: number; since: number; shared: boolean | null; priority: Priority | undefined; rank: string | null; place: string | null; unread: boolean; history: RowEvent[] } & (
  | { kind: "local"; chat: ThreadInfo; worktreePath: string | null; attentionId: string | undefined; interruptedId: string | undefined }
  | { kind: "remote"; task: RemoteTask }
);

/**
 * A task's pushes and pull requests, including its agents' and earlier branches, newest first.
 * Each pull request appears once, when it was merged or closed, otherwise when it was opened.
 */
export function historyOf(projects: Project[], statuses: Statuses, task: string): RowEvent[] {
  const paths = [task, ...projects.flatMap((p) => p.worktrees).filter((w) => w.task === task).map((w) => w.path)];
  const pushes = paths.flatMap((path) => (statuses[path]?.pushes ?? []).map((at): RowEvent => ({ kind: "push", at })));
  const all = paths.flatMap((path) => statuses[path]?.prs ?? []);
  const prs = all.filter((pr, i) => all.findIndex((other) => other.url === pr.url) === i).map((pr): RowEvent => ({ kind: "pr", at: prAt(pr), pr }));
  // Pushes have second precision. Prefer the PR when both timestamps are identical.
  return [...prs, ...pushes].sort((a, b) => b.at - a.at);
}

/**
 * A teammate's task's pull request (their app shares it while it's open or merged), as GitHub lists it (`prs`, by its URL):
 * its state, and when it was merged, closed or opened. One not listed, as the team's cloud has it: open, or merged once its
 * task's Done (when, its task's last change), a guess, as Done's set by hand.
 */
export function remoteHistory(task: RemoteTask, prs: ReadonlyMap<string, PullRequestSummary>): RowEvent[] {
  if (!task.prNumber || !task.prUrl) return [];
  const listed = prs.get(task.prUrl);
  if (listed) return [{ kind: "pr", at: prAt(listed), pr: listed }];
  return [{ kind: "pr", at: task.updatedAt, pr: { number: task.prNumber, title: task.title, url: task.prUrl, state: task.status === "done" ? "MERGED" : "OPEN", isDraft: false } }];
}

const prsByUrl = (lists: { data?: PullRequestSummary[] | undefined }[]): ReadonlyMap<string, PullRequestSummary> => new Map(lists.flatMap((q) => q.data ?? []).map((pr) => [pr.url, pr]));

/**
 * The pull requests of `projects` with a shared task in one (a teammate's, or the user's on another computer), as GitHub
 * lists them, by their URL (remoteHistory); read again `every` ms (a project's own board's, as its statuses are), or not.
 */
export function useTeammatePrs(state: AppState, projects: Project[], every: number | false): ReadonlyMap<string, PullRequestSummary> {
  const ids = projects.filter((p) => state.remoteTasks.some((t) => t.projectId === p.id && t.prUrl)).map((p) => p.id);
  return useQueries({ queries: ids.map((id) => ({ ...prsQuery(id), refetchInterval: every })), combine: prsByUrl });
}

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
  person: string | null;
  menu: MenuEntry[];
  renaming: boolean;
  /** Picked (⌘ or ⇧ clicked), to drag with others. */
  selected: boolean;
  /** What drags it. */
  drag?: Drag;
  onRenamed: (title: string | null) => void;
  /** Clicked (`e`, maybe with ⌘ or ⇧), or Enter. */
  onOpen: (e?: MouseEvent) => void;
  /** Its pushes and pull requests, if any. */
  history: ReactNode;
  /** Its lines not committed (+N −M), its agents' branches' too. */
  lines: ReactNode;
  /** Its review bots' verdicts (icon, N/M passed), once its Main agent's run them (BotTally). */
  bots?: ReactNode;
}

/** What a task's row opens, read as it's reached (pointed at, or come to by the keyboard): its chat and its changes; a teammate's, theirs. */
export function reachRow(row: Row): void {
  if (row.kind === "remote") return readRemote(row.task);
  readAhead(row.attentionId ?? row.interruptedId ?? row.chat.id);
  readChangesOf(row.chat.projectId, row.worktreePath);
}

/**
 * A task's dot under its heading's icon (in progress, alone; else over its group's icon), its title under its heading's name,
 * then its review verdict and uncommitted lines. Line counts end at the same edge with or without reviews or history.
 * Then its pull requests, priority, who made it (or Just me) and when it last changed. The ⋯ covers the time on hover. No Run (the user's call, Dec 18).
 */
export function TaskRow({ row, person, menu, renaming, selected, drag, onRenamed, onOpen, history, lines, bots }: TaskRowProps) {
  const read = () => reachRow(row);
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
      // Its state, as a check reads it (its group's, or in progress its own) and how often it repeats: neither said on it.
      data-status={row.group === "in_progress" ? row.status : row.group}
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
      {/* Where its status goes, as a sidebar row's (RowState); here a button that changes it (RowStatus). */}
      <span className="task-state">
        <RowStatus row={row} />
      </span>
      <span className="task-title">
        {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <NameIn id={row.key} className="label" text={row.title} />}
        {bots}
        {lines}
        {/* On every project's board, its project's name, at its column's right end, so every row's line up there. */}
        {row.place && <span className="task-place">{row.place}</span>}
      </span>
      <span className="task-history">{history}</span>
      <RowPriority row={row} />
      <RowPerson person={person} shared={row.shared} />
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
 * doing); Todo and Backlog, their icon with that dot over it while there's something to see (the user's call, Dec 19:
 * "todo/backlog should show the dot overlayed on the status symbol keep that"); Repeats, its icon with the dot over it only
 * while it's for you (overOf); Done and Canceled, the icon alone, never a dot (the user's calls, Dec 18: "done and canceled
 * shouldnt show status dot just the icon").
 */
export function RowState({ row }: { row: Row }) {
  if (useContext(OpeningRemote) === row.key && row.kind === "remote") return <LoaderCircle className="spin" size={14} aria-label="Opening session" />;
  if (row.kind === "local" && row.interruptedId && !row.attentionId) return <InterruptedIcon />;
  if (row.group === "in_progress") return <ActivityDot activity={activityOf(row)} />;
  return <StateIcon state={row.group} activity={overOf(row)} />;
}

/**
 * The dot over a row's icon: Todo's and Backlog's whatever it is; Repeats', only one for you, asking you (orange) or new to
 * you (blue), not its agents at work (the user's call, Dec 20: "repeats should be able to have a status (read/unread,
 * orange) which showsup in middle as a dot if present overlayed over status symbol"); none on Done's or Canceled's.
 */
function overOf(row: Row): Activity | null {
  if (row.group === "todo" || row.group === "backlog") return activityOf(row);
  if (row.group !== "recurring") return null;
  if (row.status === "needs_you") return "asking";
  return row.unread ? "new" : null;
}

/** A task's activity, by its dot (In progress's, or over Todo's and Backlog's icon): its agents at work, one asking you, or done since you last looked. */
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

/**
 * A push's: a circle with a line coming out below it, the stem every pull request's icon starts from, so the five read as
 * one (the user's call, Dec 22: "i dont want any arrows ... it should be like a circle with a line coming out of it below";
 * ArrowUp till then). Drawn as lucide's are.
 */
const PushIcon = createLucideIcon("Push", [
  ["circle", { cx: "12", cy: "6", r: "3", key: "tip" }],
  ["path", { d: "M12 9v12", key: "stem" }],
]);

/** A push's icon (--muted, as its button's or its menu line's words are), or a pull request's in its state's color. */
const EventIcon = ({ event }: { event: RowEvent }) => (event.kind === "push" ? <PushIcon size={14} className="push-icon" /> : <PullRequestIcon pr={event.pr} />);

/** A history's events, pushes one after another as one: the newest of them, and how many. */
function runsOf(history: RowEvent[]): { event: RowEvent; pushes: number }[] {
  const runs: { event: RowEvent; pushes: number }[] = [];
  for (const event of history) {
    const last = runs.at(-1);
    if (event.kind === "push" && last?.event.kind === "push") last.pushes++;
    else runs.push({ event, pushes: 1 });
  }
  return runs;
}

/**
 * Show the newest event's icon on the history button. The menu lists the same events in order, pushes one after another
 * as one line ("Pushed 3 times", the newest's age): a pull request opens the PR; a push is only said, nothing to pick (the
 * user's call, Dec 22: Changes shows what isn't committed, a branch or a commit, never what one push sent).
 */
export function RowHistory({ row, onOpen }: { row: Row; onOpen: (url: string) => void }) {
  const { menu, entry, loading } = useReadMenu();
  const { history } = row;
  const [newest] = history;
  if (!newest) return null;
  const entries = runsOf(history).map(({ event, pushes }, index): MenuEntry => {
    if (event.kind === "push") return { id: `push ${event.at} ${index}`, note: pushes > 1 ? `Pushed ${pushes} times` : "Pushed", icon: <EventIcon event={event} />, detail: since(event.at) };
    const { url, number, title } = event.pr;
    const show = () => onOpen(url);
    const pick = row.kind === "remote" ? { run: show } : entry(url, () => readPr(url, row.chat.projectId), show);
    const icon = loading === url ? <LoaderCircle size={14} className="spin" aria-label="Loading" /> : <EventIcon event={event} />;
    return { id: url, label: `#${number} ${title}`, icon, detail: since(event.at), ...pick };
  });
  const button = (
    <button type="button" className="row-button row-pr" aria-label="See history">
      <EventIcon event={newest} />
    </button>
  );
  return <Dropdown entries={entries} {...menu} trigger={button} align="end" />;
}

/**
 * Its priority, once it has one: a button its menu opens from, as its ⋯'s Priority does (the user's call, Dec 19: "priority
 * should definitely live in the menu"); none on a task shared from elsewhere: it's not its to set.
 */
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

/**
 * A board row's status, a button (the user's call, Dec 19: "remove the status from the dropdown menu, add it so you can click
 * it (on the project board only) to change it"): RowState as it was (In progress: its dot, or nothing once seen), and over it
 * the button, a square of 28 round the icon, its status's own icon (In progress's gray dot) fading in over RowState while the button
 * itself is pointed at or its picker's open (ui.css). A teammate's, theirs to set: RowState alone; one in Repeats too, its
 * icon its schedule's place, not a status to pick (the user's call, Dec 19: "u shouldnt be able to click on the status for
 * repeats nor bots"; a bot's row, BoardBots, has its mark there, no button either).
 */
function RowStatus({ row }: { row: Row }) {
  return (
    <>
      <RowState row={row} />
      {row.kind === "local" && row.group !== "recurring" && (
        <MoreMenu entries={statusMenu(row)} label={`Status: ${boardGroupName(row.group)}`} className="row-button task-status" align="start">
          <StateIcon state={row.group} />
        </MoreMenu>
      )}
    </>
  );
}
