import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { Tabs } from "radix-ui";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { boardGroupOf, taskStatus } from "../shared/kanban";
import type { Label } from "../shared/labels";
import { agentsIndex, isSessionRoot, lookup, subtreeOf } from "../shared/sessions";
import { isSideChat, type AppState, type Project, type PullRequestSummary, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { boardFacets, BoardContent, contentOf, newEntries } from "./BoardContent";
import { BoardWelcome } from "./BoardWelcome";
import { TabItem } from "./ChatTabs";
import { Kept, useDrawn } from "./kept";
import { FilterButton, useFilter } from "./Filter";
import { Find } from "./find/FindBar";
import { setIncognito, useIncognito } from "./incognito";
import { labelOf } from "./labels";
import { useBoardScroll } from "./moved";
import { NameInput } from "./NameInput";
import { renameProject, STATUS_EVERY, statusQuery } from "./queries";
import { chatState, goingOf, isNew, type Going } from "../shared/sessionState";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { useSessionRows } from "./SessionRows";
import { reachLink } from "./settingsLinks";
import { FIRST_TAB, type ProjectTab } from "./shell";
import type { ShellActions } from "./shellActions";
import { BOARD, useDropTarget } from "./sessionDrag";
import { useTabScrollbar } from "./tabScrollbar";
import { historyOf, remoteHistory, useTeammatePrs, type Row } from "./TaskRow";
import { canTrigger, TriggerMark } from "./Triggers";
import { Avatar } from "./ui/Avatar";

export type Scope = { kind: "project"; project: Project } | { kind: "all" };

export type Statuses = Record<string, WorktreeStatus>;

/**
 * A project's chats as rows (docs/design.md, Task row): each open one but a side chat (shared/sessions.ts), with the open agents
 * under it at any depth, wherever each works; its folder, where it works. A session's own chat's is its board's row; every
 * one's, its row in the sidebar (the user's call, Dec 24: agents "should basiclly be treated as swarm manager").
 */
function tasksOf(state: AppState, project: Project, statuses: Statuses, going: Going) {
  const { replying, reviewing } = going;
  const open = state.threads.filter((t) => t.projectId === project.id && !t.archivedAt && !isSideChat(t));
  const background = new Set<string>();
  for (const t of open) {
    if ((t.worktreePath && reviewing.has(t.worktreePath)) || state.work[t.id]?.some((w) => w.background && w.endedAt === null)) background.add(t.id);
  }
  // The agents under each, and the chat over it, the chats gone through once for all of them.
  const under = agentsIndex(open);
  const byId = lookup(open);
  const groups = open.map((own) => ({ chats: [own, ...subtreeOf(open, own.id, under)] satisfies [ThreadInfo, ...ThreadInfo[]], worktreePath: own.worktreePath, agents: under(own.id).map((t) => t.id) }));
  return groups.map(({ chats, worktreePath, agents }) => {
    // Its own chat: the one it's a row of.
    const [chat] = chats;
    const activity = { replying, background, requests: state.requests, subagents: state.subagents, merge: worktreePath === null ? undefined : statuses[worktreePath]?.merge };
    const request = state.teammateRequests.some((r) => chats.some((t) => t.id === r.chatId));
    const settled = chat.doneAt !== undefined || !!chat.canceledAt;
    return {
      chat,
      worktreePath,
      // Where the chat over it works (an agent's): working there too, its lines are that one's (taskTabs.ts linesOf), and its history.
      overPath: byId(chat.parentId ?? "")?.worktreePath ?? null,
      status: request ? "needs_you" as const : taskStatus(chats, activity),
      // Its dot: its own chat's state alone (sessionState.ts), as each of its tabs has its own, on its tab and on its row
      // under this one (the user's call, Dec 22: "just give each one its own state").
      state: chatState(chat, going, settled),
      // When you last wrote to it (its own chat, not its agents'), what its row says and the board's ordered by.
      at: chat.sentAt || chat.startedAt || chat.createdAt,
      since: chat.startedAt ?? chat.createdAt,
      // Its own chat new to you (its blue dot); each of its tabs is, or isn't, on its own.
      unread: isNew(chat),
      agents,
    };
  });
}

/** `statuses`, each worktree's; `prs`, GitHub's pull requests by their URL, a teammate's task's own among them (useTeammatePrs). */
export function rowsOf(state: AppState, scope: Scope["kind"], projects: Project[], { statuses, prs }: { statuses: Statuses; prs: ReadonlyMap<string, PullRequestSummary> }): Row[] {
  const placeOf = (projectId: string | null) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // A project's board, its tasks; every project's, all of them.
  const going = goingOf(state);
  const tasks = projects.flatMap((p) => tasksOf(state, p, statuses, going));
  // Every chat's row, its agents' rows under it, then the sessions' own.
  const rows = new Map<string, LocalRow>();
  for (const { chat, status, agents: _, ...task } of tasks) {
    const { worktreePath, overPath } = task;
    // Only a project on GitHub has its tasks sent to its team (cloud.ts); any other's, just its maker's.
    const shared = projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null;
    const history = worktreePath && worktreePath !== overPath ? historyOf(statuses[worktreePath]) : [];
    rows.set(chat.id, { kind: "local", ...task, chat, agents: [], status, group: boardGroupOf(status, chat), key: chat.id, title: chat.title, shared, label: labelOf(state, chat), place: placeOf(chat.projectId), history });
  }
  for (const { chat, agents } of tasks) {
    const row = rows.get(chat.id);
    if (row) row.agents = agents.flatMap((id) => rows.get(id) ?? []);
  }
  const local = tasks.flatMap(({ chat }) => (isSessionRoot(chat) ? (rows.get(chat.id) ?? []) : []));
  // Who sees an agent is its session's to say (main/cloudSync.ts sends a session's chats with it): each row under one, its.
  const share = (row: Row, shared: boolean | null): void => {
    row.shared = shared;
    if (row.kind === "local") for (const agent of row.agents) share(agent, shared);
  };
  for (const row of local) share(row, row.shared);
  const remote = state.remoteTasks
    .filter((t) => projects.some((p) => p.id === t.projectId))
    .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: boardGroupOf(task.status), status: task.status, at: task.updatedAt, since: task.createdAt, shared: true, label: undefined, place: placeOf(task.projectId), unread: false, history: remoteHistory(task, prs) }));
  // An archived task isn't on the board (Settings has it, to restore). Newest written to first, never dragged into an order.
  return [...local, ...remote].sort((a, b) => b.at - a.at);
}

/** A task's facts at its title bar's right, as its row on the board has them: the triggers of the chat its page is (`chat`), and who made it. */
export function TaskFacts({ state, task, chat }: { state: AppState; task: ThreadInfo; chat: ThreadInfo }) {
  const person = state.cloud.me?.name ?? task.creator?.name ?? null;
  return (
    <span className="task-facts">
      <TriggerMark key={chat.id} chat={chat} canChange={canTrigger(chat, state.accountId)} align="end" />
      {person && (
        <span className="pill static" aria-label="Made by">
          <Avatar name={person} />
          <span className="pill-label">{person}</span>
        </span>
      )}
    </span>
  );
}

/** Side chats aren't rows and their work never lights up the owner's row on the board or in the sidebar. */
export const boardState = (state: AppState): AppState => (state.threads.some(isSideChat) ? { ...state, threads: state.threads.filter((t) => !isSideChat(t)) } : state);

export type BoardActions = Pick<ShellActions, "openChat" | "openBesideChat" | "openRemote" | "openReview" | "newReview" | "removeReview" | "renameReview" | "openSettings" | "showProjectInSettings" | "openKanban" | "archiveSession" | "deleteSession" | "remove">;

export type LocalRow = Extract<Row, { kind: "local" }>;

/** All a row and its menus are drawn from besides the row itself: in the sidebar, it's drawn again only as one of these changes (RowTree). */
export interface MenuContext {
  /** The account signed in, whose sessions these change; and the groups they can go in. */
  accountId: string | undefined;
  labels: Label[];
  projects: Project[];
  statuses: Statuses;
  actions: BoardActions;
  openIn: (target: string) => MenuEntry;
  /** Its row's name typed over, by its key. */
  rename: (key: string) => void;
}

/** The board background and ⋯ offer the same actions. A side board shares its project's next task preference. */
function useBoardMenu(project: Project | null, justMeFor: string | null, actions: BoardActions) {
  const key = justMeFor ?? project?.id;
  const incognito = useIncognito(key);
  // Each by its key, as a menu's fixed entries are (Menu): S, as a project's own menu has Project settings; J.
  const menu: MenuEntry[] = [
    project ? { label: "Project settings", key: "s", read: reachLink, run: () => actions.showProjectInSettings(project.id) } : { label: "Settings", key: "s", run: actions.openSettings },
  ];
  if (key && !project?.needsSetup) menu.push({ label: "Just me", key: "j", checked: incognito, run: () => setIncognito(key, !incognito) });
  return { menu, incognito };
}

/**
 * A board: a project's home, or every project's (docs/design.md, The board): what's on it (BoardContent), then the box that
 * makes another session. Right-clicked anywhere but on what's on it or the box, its own menu. Its ⋯ at its title bar's right.
 * Never beside a task's chat: the board is its page. A project's page has two tabs (`tab`, ProjectTab; Mathew's calls, Dec 31
 * and Jan 1): New session, which it opens on, what a board with nothing on it shows and nothing else, its welcome and its box
 * together in its middle; and Sessions, the board as it is. Each kept as it was left while the other shows, the one box the same
 * on both (only where it sits changes).
 */
export function Kanban({ state, scope, tab, onTab, justMeFor, suggestions, composer, actions }: {
  state: AppState;
  scope: Scope;
  /** A project's page's tab shown (none: its first), and picked. */
  tab?: ProjectTab | undefined;
  onTab?: ((tab: ProjectTab) => void) | undefined;
  justMeFor: string | null;
  suggestions: ReactNode;
  composer: ReactNode;
  actions: BoardActions;
}) {
  const board = useBoard(state, scope, justMeFor, actions);
  // A project's page's tab (All projects' board has none), each drawn as it's first shown, then kept (Kept).
  const shown = board.project ? (tab ?? FIRST_TAB) : null;
  const drawn = useDrawn(shown);
  const sessions = <BoardScroll board={board} suggestions={suggestions} />;
  return (
    <div className={clsx("kanban", board.incognito && "incognito", (board.empty || shown === "home") && "blank")} data-tab={shown ?? undefined}>
      <BoardTop board={board} shown={shown} onTab={onTab} />
      {shown ? <Kept ids={drawn} shown={shown} view={(part) => (part === "home" ? <BoardHome board={board} /> : sessions)} /> : sessions}
      {composer}
    </div>
  );
}

/** What a board draws from: its project (none: All projects'), its rows and what else is on it, its filter, its menu and scroll. */
function useBoard(state: AppState, scope: Scope, justMeFor: string | null, actions: BoardActions) {
  const project = scope.kind === "project" ? scope.project : null;
  const projects = useMemo(() => (scope.kind === "all" ? state.projects : [project].filter((p) => p !== null)), [scope.kind, project, state.projects]);
  const scopeKey = `${state.cloud.currentTeam}:${project?.id ?? scope.kind}`;
  const scroll = useBoardScroll(scopeKey);
  // A project's own board keeps its worktrees' pull requests and merges fresh.
  const { statuses, prs } = useBoardStatuses(state, projects, project ? STATUS_EVERY : false);
  const { menu, incognito } = useBoardMenu(project, justMeFor, actions);
  const rows = useMemo(() => rowsOf(state, scope.kind, projects, { statuses, prs }), [state, scope.kind, projects, statuses, prs]);
  const { drawer, letGo, context } = useSessionRows({ state, projects, statuses, actions, scope: scope.kind });
  // What's on it, and its one filter over all of it, which its title bar has (FilterButton).
  const content = useMemo(() => contentOf(state, projects, rows), [state, projects, rows]);
  const filter = useFilter(scopeKey, useMemo(() => boardFacets(state, content), [state, content]));
  const drop = useDropTarget("board", BOARD);
  // Nothing on it yet, no session of anyone's and no PR bot: its column and box narrower (.kanban.blank), and its welcome; not the
  // welcome where its folder's disconnected (no box to start one in), though its notice stands in the box's narrower place.
  const empty = content.reviews.length + rows.length === 0;
  const blank = !project?.needsSetup && empty;
  const entries: MenuEntry[] = project?.needsSetup ? menu : [{ label: "New", submenu: newEntries(projects, actions) }, "separator", ...menu];
  return { project, scopeKey, scroll, menu, entries, incognito, content, filter, drop, letGo, empty, blank, drawn: { scope: scope.kind, scopeKey, rows, content, filter, context, drawer } };
}

type Board = ReturnType<typeof useBoard>;

/** Over what a board shows: its title bar, its filter there on Sessions (what it filters); a project's page's tabs under it; its find. */
function BoardTop({ board, shown, onTab }: { board: Board; shown: ProjectTab | null; onTab: ((tab: ProjectTab) => void) | undefined }) {
  const { project, content } = board;
  const home = shown === "home";
  return (
    <>
      <BoardHead project={project} menu={board.menu} filter={!home && content.sessions.length + content.team.length > 0 && <FilterButton filter={board.filter} />} />
      {shown && onTab && (
        <header className="bar main-header">
          <ProjectTabs tab={shown} onPick={onTab} />
        </header>
      )}
      <Find id={`board:${board.scopeKey}`} region="main" />
    </>
  );
}

/** What's on a board, scrolled (a project's page's Sessions tab), as the board is: with nothing on it yet, its welcome. */
function BoardScroll({ board, suggestions }: { board: Board; suggestions: ReactNode }) {
  const { scroll } = board;
  return (
    <RightClickMenu entries={board.entries}>
      <div ref={scroll.ref} className="kanban-scroll" {...board.drop} onScroll={scroll.onScroll} onClick={(e) => e.target === e.currentTarget && board.letGo()}>
        <div className="kanban-tasks">
          <BoardContent {...board.drawn} />
          {suggestions}
        </div>
        {board.blank && <BoardWelcome />}
      </div>
    </RightClickMenu>
  );
}

/** A project's page's New session tab: Void's logo and its question, over the box (the one the page has: its CSS puts both in the page's middle). */
function BoardHome({ board }: { board: Board }) {
  return (
    <RightClickMenu entries={board.entries}>
      <div className="kanban-home">
        <BoardWelcome question={!board.project?.needsSetup} />
      </div>
    </RightClickMenu>
  );
}

/** A project's page's tabs, in a session's tab bar's place and look (TabItem), as a PR bot's page's are (BotPage's BotTabs). */
const PROJECT_TABS: { value: ProjectTab; label: string }[] = [
  { value: "home", label: "New session" },
  { value: "sessions", label: "Sessions" },
];

function ProjectTabs({ tab, onPick }: { tab: ProjectTab; onPick: (tab: ProjectTab) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const scrollbar = useTabScrollbar(list);
  // Picked from the keyboard (a click picks it as it's clicked: TabItem).
  const picked = (value: string) => {
    const to = PROJECT_TABS.find((t) => t.value === value);
    if (to) onPick(to.value);
  };
  return (
    <Tabs.Root className="main-tabs" value={tab} activationMode="manual" onValueChange={picked}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="The project's new session and its sessions" {...scrollbar.events}>
        {PROJECT_TABS.map(({ value, label }) => (
          <TabItem key={value} value={value} label={label} selected={value === tab} onPick={() => onPick(value)} />
        ))}
      </Tabs.List>
      {scrollbar.bar}
    </Tabs.Root>
  );
}

const statusesOf = (all: { data?: Statuses | undefined }[]): Statuses => Object.fromEntries(all.flatMap((q) => Object.entries(q.data ?? {})));

/**
 * `projects`' worktrees' statuses, every one's, each row's (not only those a task's page shows: statusFocus); and the pull
 * requests of their shared tasks, as GitHub lists them (useTeammatePrs). Both read again `every` ms, or not.
 */
function useBoardStatuses(state: AppState, projects: Project[], every: number | false) {
  const statuses = useQueries({ queries: projects.map((p) => ({ ...statusQuery(p.id), queryFn: () => api.getStatus(p.id), refetchInterval: every, refetchOnWindowFocus: true })), combine: statusesOf });
  return { statuses, prs: useTeammatePrs(state, projects, every) };
}

/** A board's title bar: its filter (`filter`), then its actions in its ⋯. */
function BoardHead({ project, menu, filter }: { project: Project | null; menu: MenuEntry[]; filter: ReactNode }) {
  return (
    <BoardTitle project={project}>
      <div className="board-tools">
        {filter}
        <MoreMenu className="icon-button board-more" entries={menu} />
      </div>
    </BoardTitle>
  );
}

/** A board's title bar: its name (a project's renamed in place, double-clicked); at its right, its tools (`children`). */
function BoardTitle({ project, children }: { project: Project | null; children: ReactNode }) {
  const [renaming, setRenaming] = useState(false);
  return (
    <header className="bar board-bar page-title">
      {renaming && project ? (
        <NameInput
          className="board-rename"
          label="Name"
          value={project.name}
          onDone={(next) => {
            setRenaming(false);
            if (next) renameProject(project.id, next);
          }}
        />
      ) : (
        <span className="bar-title board-title" data-renames={project ? "" : undefined} onClick={() => project && setRenaming(true)}>
          {/* Its words in a box of their own, cut short at its end, so the name's box centers them as a crumb does (ui.css). */}
          <span className="label">{project ? project.name : "All projects"}</span>
        </span>
      )}
      {children}
    </header>
  );
}
