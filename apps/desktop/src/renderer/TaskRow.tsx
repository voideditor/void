import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { GitCommitHorizontal, LoaderCircle } from "lucide-react";
import { useContext, type MouseEvent, type ReactNode } from "react";
import type { BoardGroup, TaskStatus } from "../shared/kanban";
import { GROUPS_ON, STATUS_FIRST, type Label } from "../shared/labels";
import type { AppState, Project, PullRequestSummary, RemoteTask, ThreadInfo, WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { readAhead } from "./chatMessages";
import { toggleSession, type RowPlace } from "./foldedSessions";
import { NameInput } from "./NameInput";
import { RowGroup, type Relabel } from "./GroupMenu";
import { compact } from "./LineCounts";
import { PullRequestIcon } from "./PullRequestIcon";
import { RowOwner, RowPerson } from "./RowPeople";
import { prsQuery, readPr, useReadMenu } from "./queries";
import { OpeningRemote, readRemote } from "./remoteReads";
import { Dropdown, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import type { dragFrom } from "./sessionDrag";
import type { ChatState } from "./sessionState";
import { TriggerMark } from "./Triggers";
import { IconIn, markOf, type Activity } from "./stateIcons";
import { useNow } from "./clock";
import { ExpandButton } from "./ui/ExpandButton";
import { report } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";

/**
 * A pull request a task made (its branch's, its earlier branches'), as its row lists it: its branch (none, not known), and its
 * lines too, where GitHub's said them.
 */
export type RowPr = Pick<PullRequestSummary, "number" | "title" | "url" | "state" | "isDraft" | "headRefName" | "additions" | "deletions">;

/**
 * What was done with a task's work, as its row's history lists it: a push (to which branch), or a pull request (opened, or merged
 * or closed since).
 */
export type RowEvent = { kind: "push"; at: number; branch: string } | { kind: "pr"; at: number | null; pr: RowPr };

/** A history's order, newest first; a pull request with no date (a teammate's GitHub hasn't listed: remoteHistory), last. */
export const newestFirst = (a: RowEvent, b: RowEvent) => (b.at ?? 0) - (a.at ?? 0);

/** When a pull request was last moved on: merged, closed, else opened. */
const prAt = (pr: Pick<PullRequestSummary, "state" | "createdAt" | "mergedAt" | "closedAt">) => pr.mergedAt || (pr.state === "CLOSED" ? pr.closedAt : 0) || pr.createdAt;

/**
 * A local task opens its main chat unless a chat needs attention or was interrupted. A remote task opens the shared view.
 * `status`, its own; `group`, where it shows (boardGroupOf). `shared` null: a task never shared.
 * `unread`: its own chat is new to you. `history`: its pushes and pull requests, newest first. `at`: when you last sent
 * it a message (a teammate's, when it last changed), what the board's ordered by, newest first. A local one's `state`: its
 * own chat's (sessionState.ts), its dot's; each of its tabs has its own; but a bot's session's, the most pressing of all of its
 * chats' (Kanban.tsx rowsOf), as nothing under it has a row.
 */
export type Row = { key: string; title: string; group: BoardGroup; status: TaskStatus; at: number; since: number; shared: boolean | null; label: Label | undefined; place: string | null; unread: boolean; history: RowEvent[] } & (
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

/** Its arrow, right after its name, in the sidebar and on the board alike: its agents' rows under it folded away, or shown again, there alone (`place`). */
export function RowFold({ row, open, place }: Pick<Nested, "row"> & { open: boolean; place: RowPlace }) {
  return <ExpandButton label="Tabs" about={row.title} open={open} onToggle={() => toggleSession(place, row.key)} />;
}

/**
 * A chat's pushes and pull requests, its own worktree's (`status`: its branch's, and its earlier branches'), newest first: never
 * its agents', whose rows have theirs (the user's call, Dec 25: "yes per session"). A pull request's at when it was merged or
 * closed, otherwise when it was opened.
 */
export function historyOf(status: WorktreeStatus | undefined): RowEvent[] {
  const pushes = (status?.pushes ?? []).map(({ at, branch }): RowEvent => ({ kind: "push", at, branch }));
  const prs = (status?.prs ?? []).map((pr): RowEvent => ({ kind: "pr", at: prAt(pr), pr }));
  // Pushes have second precision. Prefer the PR when both timestamps are identical.
  return [...prs, ...pushes].sort(newestFirst);
}

/**
 * A teammate's task's pull request (their app shares it while it's open or merged), as GitHub lists it (`prs`, by its URL):
 * its state, and when it was merged, closed or opened. One not listed, as the team's cloud has it: open, or merged once its
 * task's Done, a guess, as Done's set by hand; with no date, as the cloud has none of a pull request's own, never its task's last
 * change in one's place (the user's call, Jan 1: "pr/merge obviously").
 */
export function remoteHistory(task: RemoteTask, prs: ReadonlyMap<string, PullRequestSummary>): RowEvent[] {
  if (!task.prNumber || !task.prUrl) return [];
  const listed = prs.get(task.prUrl);
  if (listed) return [{ kind: "pr", at: prAt(listed), pr: listed }];
  return [{ kind: "pr", at: null, pr: { number: task.prNumber, title: task.title, url: task.prUrl, state: task.status === "done" ? "MERGED" : "OPEN", isDraft: false, headRefName: "" } }];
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

export function since(at: number, now = Date.now()): string {
  const seconds = Math.max(0, (now - at) / 1000);
  const units: [string, number][] = [["y", 365 * 86400], ["w", 7 * 86400], ["d", 86400], ["h", 3600], ["m", 60]];
  for (const [unit, size] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  return "now";
}

interface TaskRowProps extends Nested {
  /** A teammate's: whose it is. */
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
  /** Its lines (+N −M: rowMenus.tsx rowDetails): its own; folded, its agents' too. */
  lines: ReactNode;
  /** Yours: its group's tag a button, its menu changing it (`labels`, all of them). */
  relabel?: Relabel | undefined;
  /** Yours: its triggers changed from their mark. */
  canRetrigger: boolean;
  /** Yours: dragged onto another's rows, it goes under that one (sessionDrag.tsx dragFrom). */
  drag?: ReturnType<typeof dragFrom> | undefined;
}

/** What a task's row opens, read as it's reached (pointed at, or come to by the keyboard): its chat; a teammate's, theirs. */
export function reachRow(row: Row): void {
  if (row.kind === "remote") return readRemote(row.task);
  readAhead(row.chat.id);
}

/**
 * A task's group's tag, its title (an agent's, both a level in for each level down), its triggers' icon, its arrow with agents under
 * it. At its right, its lines, its pull requests, its dot, its Just me mark and, last, when you last wrote to it (the user's
 * call, Dec 28: "put the owner and hour on the very right ... instead of having status go"), which the ⋯ covers on hover. No Run
 * (the user's call, Dec 18).
 */
export function TaskRow({ row, depth, open, person, menu, renaming, selected, onRenamed, onOpen, history, lines, relabel, canRetrigger, drag }: TaskRowProps) {
  const read = () => reachRow(row);
  const line = (
    <div
      className={clsx("list-item task-row", depth > 0 && "sub", row.place && "placed")}
      style={depth > 0 ? { "--depth": depth } : undefined}
      {...(!renaming && drag)}
      role="button"
      aria-description={row.shared ? "Shared with team" : undefined}
      tabIndex={0}
      data-title={row.title}
      data-key={row.key}
      // Its state, as a check reads it (its group's, or in progress its own): not said on it.
      data-status={row.group === "in_progress" ? row.status : row.group}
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
      <RowLead row={row} relabel={relabel} />
      <span className="task-title">
        <RowOwner person={person} shared={row.shared} />
        {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <NameIn id={row.key} className="label" text={row.title} />}
        {/* Between its name and its arrow (Andrew's call, Dec 29, as from Dec 27; before its name for a day). */}
        {row.kind === "local" && <TriggerMark chat={row.chat} canChange={canRetrigger} />}
        {open !== null && !renaming && <RowFold row={row} open={open} place="board" />}
        {/* On every project's board, its project's name, a column between those and what's at the right. */}
        {row.place && <span className="task-place">{row.place}</span>}
      </span>
      <span className="task-marks">
        {lines}
        <span className="task-history">{history}</span>
        {!STATUS_FIRST && <RowState row={row} className="task-state" />}
        <RowPerson shared={row.shared} />
      </span>
      <RowTime at={row.at} />
      <span className="row-buttons task-more">
        <MoreMenu entries={menu} align="end" />
      </span>
    </div>
  );
  return <RightClickMenu entries={menu}>{line}</RightClickMenu>;
}

/** What a board row starts with, where a sidebar row's icon is: its status (STATUS_FIRST), or its group; nothing, nor any room for one, with groups off (GROUPS_ON; the user's call, Dec 27: "not left indent the items"). */
function RowLead({ row, relabel }: Pick<TaskRowProps, "row" | "relabel">) {
  if (STATUS_FIRST) return <RowState row={row} className="task-state" />;
  return GROUPS_ON && <RowGroup label={row.label} relabel={relabel} className="task-lead" />;
}

/**
 * What a session's doing, on its board row and its sidebar row alike, in its place there (`className`), changing in place
 * (IconIn): its dot alone, its own chat's (asking you, cut off by a quit, at work, or new to you: sessionState.ts; none of
 * those, its place blank: markOf).
 */
export function RowState({ row, className }: { row: Row; className: string }) {
  return <IconIn className={className} {...stateOf(row, useContext(OpeningRemote) === row.key && row.kind === "remote")} />;
}

/** A row's state's icon, and what it shows (IconIn's `shows`). */
function stateOf(row: Row, opening: boolean): { shows: string; icon: ReactNode } {
  if (opening) return { shows: "opening", icon: <LoaderCircle className="spin" size={14} aria-label="Opening session" /> };
  // No statuses (the user's call, Dec 21): every session's its dot alone, what its agents are doing.
  return markOf(doingOf(row));
}

/** What a session's doing, as its dot shows it: its own chat's state, or a teammate's as the team's cloud has it; null, idle. */
export const doingOf = (row: Row) => (row.kind === "local" ? row.state : remoteState(row));

/** A teammate's session's, as the team's cloud has its status: one asking them, or at work. */
function remoteState(row: Row): Activity | null {
  if (row.status === "working") return "running";
  return row.status === "needs_you" ? "asking" : null;
}

/** When it last changed ("now", "5m"), drawn again as the clock ticks: it never stays "now" while nothing else changes. */
export function RowTime({ at }: { at: number }) {
  const now = useNow();
  return <span className="task-time">{since(at, now)}</span>;
}

/**
 * A push's icon, a commit's, a dot on its line (the user's call, Dec 31: "dont make push an up icon make it a commit -0- icon u
 * know what i mean"; an arrow up out of its line before that, and Andrew's branch icon, the branch picker's, from Dec 24), in
 * --muted, as its button's or its menu line's words are; or a pull request's, in its state's color.
 */
const EventIcon = ({ event }: { event: RowEvent }) => (event.kind === "push" ? <GitCommitHorizontal size={14} className="push-icon" /> : <PullRequestIcon pr={event.pr} />);

/** One of a history's events, or pushes one after another as one: the newest of them, and how many. */
type EventRun = { event: RowEvent; pushes: number };

/** A history's events, pushes one after another as one, newest first. */
function runsOf(history: RowEvent[]): EventRun[] {
  const runs: EventRun[] = [];
  for (const event of history) {
    const last = runs.at(-1);
    if (event.kind === "push" && last?.event.kind === "push") last.pushes++;
    else runs.push({ event, pushes: 1 });
  }
  return runs;
}

type PrEvent = Extract<RowEvent, { kind: "pr" }>;

/**
 * A history as its menu lists it: but the pushes a pull request has, to its branch while it took them (an open one's, all; a
 * merged or closed one's, till then: its `at`, prAt), seen in it (the user's call, Jan 1: "no point in showing the pushes/commits
 * that came immediately before a PR/merge, because one can see that inside of the PR itself"; every push, Andrew's of Dec 20, till
 * then), a folded row's agents' too (rowMenus.tsx rowDetails). Those none has stay: after it merged or closed (on a new branch, or
 * its own), to a branch while none's been opened from it yet.
 */
function listedOf(history: RowEvent[]): RowEvent[] {
  const prs = history.filter((event): event is PrEvent => event.kind === "pr");
  const held = (push: { at: number; branch: string }) => prs.some(({ pr, at }) => pr.headRefName === push.branch && (pr.state === "OPEN" || push.at <= (at ?? 0)));
  return history.filter((event) => event.kind === "pr" || !held(event));
}

/**
 * What its button shows, what's still open (the user's call, Jan 1, of four shown: "should we show pushes if there are prior
 * merges/prs?"): the menu's first line where that's pushes, no pull request's (listedOf), as work none has yet; else an open
 * one (a draft too; the newest, if more), and with none open, the first line, a merged or closed one. The newest alone till
 * then, pushes to an open one too (Andrew's call, Dec 20).
 */
function shownOf(runs: EventRun[]): EventRun | undefined {
  const [first] = runs;
  if (first?.event.kind === "push") return first;
  return runs.find(({ event }) => event.kind === "pr" && event.pr.state === "OPEN") ?? first;
}

const pushesWord = (n: number) => (n === 1 ? "1 push" : `${n} pushes`);
const prsWord = (n: number) => (n === 1 ? "1 pull request" : `${n} pull requests`);

/**
 * Where a branch's pushes are on GitHub (`repo`, github.com/owner/name): its activity, each push there with what it sent, kept once
 * the branch is gone (merged and deleted), as its commits' page isn't.
 */
const pushesOn = (repo: string, branch: string) => `https://${repo}/activity?ref=${encodeURIComponent(branch)}`;

/** A pull request's lines, at its line's right: those it has, one alone where the other's none, as a turn's files say theirs. */
function PrLines({ pr: { additions = 0, deletions = 0 } }: { pr: RowPr }) {
  if (additions + deletions === 0) return null;
  return (
    <span className="line-counts" role="img" aria-label={`Changes: ${additions} lines added, ${deletions} removed`}>
      {additions > 0 && <span className="added">+{compact.format(additions)}</span>}
      {deletions > 0 && <span className="removed">−{compact.format(deletions)}</span>}
    </span>
  );
}

/**
 * A pull request's line's end in a row's history: its lines as GitHub counts them, then when it was merged (a closed one, when it
 * closed; else when it was opened: its event's `at`, prAt), where a push's line has its time (the user's calls, Jan 1: "for pr
 * like here include time too to right", "pr/merge obviously"; none from Dec 31 till then). With no date (remoteHistory), no age;
 * with no lines either, nothing: its title and number, at its start, are where they'll be once GitHub lists it.
 */
function prEnd(pr: RowPr, at: number | null): ReactNode {
  const lines = (pr.additions ?? 0) + (pr.deletions ?? 0) > 0;
  if (!lines && at === null) return undefined;
  return (
    <>
      <PrLines pr={pr} />
      {at !== null && <span className="menu-when">{since(at)}</span>}
    </>
  );
}

/**
 * Show what's still open on the history button (shownOf): its icon and how many right after it, both the button (Andrew's call,
 * Dec 28: "just put the number 18 to the immediate right"): pushes, that line's; a pull request, how many the menu lists, open,
 * merged and closed alike (the user's call, Jan 1: "the number of PRs+merges in the menu total to the right of the icon"; its icon
 * alone till then, as a number by it would read as its own). The menu lists its events in order (listedOf): a pull request as its
 * tab names it, its title cut short, its number after it, faint, and its lines at its right (the user's call, Dec 31: "see how the
 * pull request is displayed here ... the title and then the number more dimly"), opening it; pushes one after another as one line
 * ("3 pushes", the newest's age), opening its branch's on GitHub, the project's repository there (`repo`; none, only said).
 */
export function RowHistory({ row, repo, onOpen }: { row: Row; repo: string | null; onOpen: (url: string) => void }) {
  const { menu, entry, loading } = useReadMenu();
  const runs = runsOf(listedOf(row.history));
  const shown = shownOf(runs);
  if (!shown) return null;
  const prs = runs.filter(({ event }) => event.kind === "pr").length;
  const count = shown.event.kind === "push" ? shown.pushes : prs;
  const entries = runs.map(({ event, pushes }, index): MenuEntry => {
    if (event.kind === "push") {
      const said = { id: `push ${event.at} ${index}`, icon: <EventIcon event={event} />, detail: since(event.at) };
      if (!repo || !event.branch) return { ...said, note: pushesWord(pushes) };
      return { ...said, label: pushesWord(pushes), run: () => void api.openExternal(pushesOn(repo, event.branch)).catch(report) };
    }
    const { url, number, title } = event.pr;
    const show = () => onOpen(url);
    const pick = row.kind === "remote" ? { run: show } : entry(url, () => readPr(url, row.chat.projectId), show);
    const icon = loading === url ? <LoaderCircle size={14} className="spin" aria-label="Loading" /> : <EventIcon event={event} />;
    const end = prEnd(event.pr, event.at);
    return { id: url, label: title, tag: `#${number}`, brief: true, icon, ...(end !== undefined && { detail: end }), ...pick };
  });
  const button = (
    <button type="button" className="row-button row-pr" aria-label="See history" aria-description={shown.event.kind === "push" ? pushesWord(count) : prsWord(count)}>
      <EventIcon event={shown.event} />
      <span className="history-count">{count}</span>
    </button>
  );
  return <Dropdown entries={entries} {...menu} trigger={button} align="end" />;
}
