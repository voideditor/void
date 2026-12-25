import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { ChevronRight, GitBranch, LoaderCircle } from "lucide-react";
import { useContext, type MouseEvent, type ReactNode } from "react";
import type { BoardGroup, TaskStatus } from "../shared/kanban";
import type { Label } from "../shared/labels";
import type { AppState, Project, PullRequestSummary, Recurring, RemoteTask, ThreadInfo } from "../shared/types";
import { readAhead } from "./chatMessages";
import { toggleSession } from "./foldedSessions";
import type { Statuses } from "./Kanban";
import { LineCounts } from "./LineCounts";
import { linesOf } from "./taskTabs";
import { NameInput } from "./NameInput";
import { RowGroup, type Relabel } from "./GroupMenu";
import { PullRequestIcon } from "./PullRequestIcon";
import { prsQuery, readPr, useReadMenu } from "./queries";
import { OpeningRemote, readRemote } from "./remoteReads";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { RowPerson } from "./RowPeople";
import type { ChatState } from "./sessionState";
import { IconIn, markOf, StateIcon, type Activity } from "./stateIcons";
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
 * `unread`: its own chat is new to you. `history`: its pushes and pull requests, newest first. `at`: when you last sent
 * it a message (a teammate's, when it last changed), what the board's ordered by, newest first. A local one's `state`: its
 * own chat's (sessionState.ts), its dot's; each of its tabs has its own.
 */
export type Row = { key: string; title: string; group: BoardGroup; status: TaskStatus; repeats: Recurring | null; at: number; since: number; shared: boolean | null; label: Label | undefined; place: string | null; unread: boolean; history: RowEvent[] } & (
  /**
   * `worktreePath`, where its own chat works; `overPath`, where the chat over it does (an agent's); `agents`, the rows of the
   * agents directly under it, in their bar's order, a level in (Nested).
   */
  | { kind: "local"; chat: ThreadInfo; worktreePath: string | null; overPath: string | null; state: ChatState | null; agents: Row[] }
  | { kind: "remote"; task: RemoteTask }
);

export const agentsOf = (row: Row): Row[] => (row.kind === "local" ? row.agents : []);

/** Whether `chat` is one of `rows`' or under one, at any depth. */
export const holds = (rows: readonly Row[], chat: string): boolean => rows.some((row) => row.key === chat || holds(agentsOf(row), chat));

/** A row where it's drawn: `depth`, how many levels in; `open`, whether the agents' under it show there too (none under it, null). */
export type Nested = { row: Row; depth: number; open: boolean | null };

/**
 * `rows` as the board draws them, top to bottom, nested as in the sidebar (SidebarSessions.tsx RowTree; the user's call, Dec 25:
 * "in the board, nested sessions should appear basically exactly the way they do in the sidebar"): each followed by its agents',
 * a level in for each level down, at any depth, unless they're folded away (`folded`: foldedSessions.ts).
 */
export function nested(rows: readonly Row[], folded: ReadonlySet<string>, depth = 0): Nested[] {
  return rows.flatMap((row) => {
    const agents = agentsOf(row);
    const open = agents.length > 0 ? !folded.has(row.key) : null;
    return [{ row, depth, open }, ...(open ? nested(agents, folded, depth + 1) : [])];
  });
}

/** Its arrow, right after its name, in the sidebar and on the board alike: its agents' rows under it folded away, or shown again. */
export function RowFold({ row, open }: Pick<Nested, "row"> & { open: boolean }) {
  return (
    <button type="button" className="row-expand" aria-label="Tabs" aria-description={row.title} aria-expanded={open} onClick={() => toggleSession(row.key)}>
      <ChevronRight size={10} />
    </button>
  );
}

/**
 * A session's pushes and pull requests, over the folders its chats work in (`folders`: its tabs' branches' too, and their
 * earlier branches), newest first. Each pull request appears once, when it was merged or closed, otherwise when it was opened.
 */
export function historyOf(statuses: Statuses, paths: readonly string[]): RowEvent[] {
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

/** A chat's lines (+N −M), as its tab has them (taskTabs.ts linesOf): its own, never its agents', whose rows and tabs have theirs. */
export function linesOfRow(row: Row, statuses: Statuses): ReactNode {
  return row.kind === "local" ? <LineCounts lines={linesOf(statuses, row.worktreePath, row.overPath)} /> : null;
}

export function since(at: number, now = Date.now()): string {
  const seconds = Math.max(0, (now - at) / 1000);
  const units: [string, number][] = [["y", 365 * 86400], ["w", 7 * 86400], ["d", 86400], ["h", 3600], ["m", 60]];
  for (const [unit, size] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  return "now";
}

interface TaskRowProps extends Nested {
  person: string | null;
  menu: MenuEntry[];
  renaming: boolean;
  /** Picked (⌘ or ⇧ clicked), to act on with the others picked. */
  selected: boolean;
  onRenamed: (title: string | null) => void;
  /** Clicked (`e`, maybe with ⌘ or ⇧), or Enter. */
  onOpen: (e?: MouseEvent) => void;
  /** Its pushes and pull requests, if any. */
  history: ReactNode;
  /** Its own lines (+N −M: linesOfRow). */
  lines: ReactNode;
  /** Yours: its group's tag a button, its menu changing it (`labels`, all of them). */
  relabel?: Relabel | undefined;
}

/** What a task's row opens, read as it's reached (pointed at, or come to by the keyboard): its chat; a teammate's, theirs. */
export function reachRow(row: Row): void {
  if (row.kind === "remote") return readRemote(row.task);
  readAhead(row.chat.id);
}

/**
 * A task's status where its row starts, its title past it (an agent's, both a level in for each level down), its arrow with
 * agents under it, then its lines, which end at the same edge with or without history. Then its pull requests, its group's
 * tag, who made it (or Just me) and when you last wrote to it (Andrew's calls, Dec 22: "i liked it more the original way"; Dec
 * 25, the tags and the dots the other way round for a day: "i want to keep left"). The ⋯ covers the time on hover. No Run (the
 * user's call, Dec 18).
 */
export function TaskRow({ row, depth, open, person, menu, renaming, selected, onRenamed, onOpen, history, lines, relabel }: TaskRowProps) {
  const read = () => reachRow(row);
  const line = (
    <div
      className={clsx("list-item task-row", depth > 0 && "sub")}
      style={depth > 0 ? { "--depth": depth } : undefined}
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
      {/* Where its status goes, as a sidebar row's (RowState). */}
      <RowState row={row} className="task-state" />
      <span className="task-title">
        {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <NameIn id={row.key} className="label" text={row.title} />}
        {open !== null && !renaming && <RowFold row={row} open={open} />}
        {lines}
        {/* On every project's board, its project's name, at its column's right end, so every row's line up there. */}
        {row.place && <span className="task-place">{row.place}</span>}
      </span>
      <span className="task-history">{history}</span>
      <RowGroup label={row.label} relabel={relabel} className="task-group" />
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
 * What a session's doing, on its board row and its sidebar row alike, in its place there (`className`), changing in place
 * (IconIn): its dot alone, its own chat's (asking you, cut off by a quit, at work, or new to you: sessionState.ts; none of
 * those, its quiet twin: markOf); Repeats, its icon with the dot over it only while it's for you (overOf).
 */
export function RowState({ row, className }: { row: Row; className: string }) {
  return <IconIn className={className} {...stateOf(row, useContext(OpeningRemote) === row.key && row.kind === "remote")} />;
}

/** A row's state's icon, and what it shows (IconIn's `shows`). */
function stateOf(row: Row, opening: boolean): { shows: string; icon: ReactNode } {
  if (opening) return { shows: "opening", icon: <LoaderCircle className="spin" size={14} aria-label="Opening session" /> };
  const state = row.kind === "local" ? row.state : remoteState(row);
  // No statuses (the user's call, Dec 21): every session's its dot alone, what its agents are doing; Repeats', its icon.
  if (row.group !== "recurring" || state === "interrupted") return markOf(state);
  return { shows: "recurring", icon: <StateIcon state={row.group} activity={overOf(row, state)} /> };
}

/**
 * The dot over a Repeats row's icon: only one for you, asking you (orange) or new to you (blue), not its agents at work (the
 * user's call, Dec 20: "repeats should be able to have a status (read/unread, orange) which showsup in middle as a dot if
 * present overlayed over status symbol").
 */
function overOf(row: Row, state: Activity | null): Activity | null {
  if (state === "asking") return "asking";
  return row.unread ? "new" : null;
}

/** A teammate's session's, as the team's cloud has its status: one asking them, or at work. */
function remoteState(row: Row): Activity | null {
  if (row.status === "working") return "running";
  return row.status === "needs_you" ? "asking" : null;
}

/** When it last changed ("now", "5m"), drawn again as the clock ticks: it never stays "now" while nothing else changes. */
function RowTime({ at }: { at: number }) {
  const now = useNow();
  return <span className="task-time">{since(at, now)}</span>;
}

/**
 * A push's icon, the branch picker's (the user's call, Dec 24), in --muted, as its button's or its menu line's words are; or
 * a pull request's, in its state's color.
 */
const EventIcon = ({ event }: { event: RowEvent }) => (event.kind === "push" ? <GitBranch size={14} className="push-icon" /> : <PullRequestIcon pr={event.pr} />);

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
