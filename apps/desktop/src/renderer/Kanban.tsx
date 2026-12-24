import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { useMemo, useState, type ReactNode } from "react";
import { boardGroupOf, taskStatus } from "../shared/kanban";
import { lookup, sessionIdOf, tabsIn } from "../shared/sessions";
import { isSideChat, type AppState, type Project, type PullRequestSummary, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { BoardContent, newEntries } from "./BoardContent";
import { Find } from "./find/FindBar";
import { setIncognito, useIncognito } from "./incognito";
import { labelOf } from "./labels";
import { useBackScroll } from "./moved";
import { NameInput } from "./NameInput";
import { renameProject, STATUS_EVERY, statusQuery } from "./queries";
import { chatState, goingOf, isNew, pressing, type Going } from "./sessionState";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { useSessionRows } from "./SessionRows";
import { reachLink } from "./settingsLinks";
import type { ShellActions } from "./shellActions";
import { historyOf, remoteHistory, useTeammatePrs, type Row } from "./TaskRow";
import { Avatar } from "./ui/Avatar";

export type Scope = { kind: "project"; project: Project } | { kind: "all" };

export type Statuses = Record<string, WorktreeStatus>;

/**
 * A project's sessions: each open chat that's a session's own (shared/sessions.ts: linked to no other's), with its open tabs
 * (those linked to it), wherever each works; its folder, where its own chat works.
 */
function tasksOf(state: AppState, project: Project, statuses: Statuses, going: Going) {
  const { replying } = going;
  const open = state.threads.filter((t) => t.projectId === project.id && !t.archivedAt && !isSideChat(t));
  const background = new Set<string>();
  for (const t of open) if (state.work[t.id]?.some((w) => w.background && w.endedAt === null)) background.add(t.id);
  const byId = lookup(state.threads);
  // Each session's open tabs, the chats gone through once for all of them.
  const tabs = new Map<string, ThreadInfo[]>();
  for (const t of open) if (t.taskId) (tabs.get(t.taskId) ?? tabs.set(t.taskId, []).get(t.taskId))?.push(t);
  const groups = open.filter((t) => sessionIdOf(t, byId) === t.id).map((root) => ({ chats: [root, ...tabsIn(tabs.get(root.id) ?? [], root.id)] satisfies [ThreadInfo, ...ThreadInfo[]], worktreePath: root.worktreePath }));
  return groups.map(({ chats, worktreePath }) => {
    // Its main agent: its own chat.
    const [chat] = chats;
    const activity = { replying, background, requests: state.requests, subagents: state.subagents, merge: worktreePath === null ? undefined : statuses[worktreePath]?.merge };
    const request = state.teammateRequests.some((r) => chats.some((t) => t.id === r.chatId));
    const settled = chat.doneAt !== undefined || !!chat.canceledAt;
    // Whose state its row shows: a bot's session's, all its tabs', as they're in no list of their own (a bot isn't in the sidebar).
    const said = chat.botId ? chats : [chat];
    return {
      chat,
      worktreePath,
      // Where its chats work, its own chat's first, each once: its lines and history add up over them.
      folders: [...new Set(chats.flatMap((t) => (t.worktreePath === null ? [] : [t.worktreePath])))],
      status: request ? "needs_you" as const : taskStatus(chats, activity),
      // Its dot: its own chat's state alone (sessionState.ts), as each of its tabs has its own, on its tab and on its row
      // under this one in the sidebar (the user's call, Dec 22: "just give each one its own state").
      state: pressing(said.map((t) => chatState(t, going, settled))),
      // When you last wrote to it (its own chats, not its agents'), what its row says and the board's ordered by.
      at: Math.max(...chats.filter((t) => !t.role || t === chat).map((t) => t.sentAt || t.startedAt || t.createdAt)),
      since: chat.startedAt ?? chat.createdAt,
      // Its own chat new to you (its blue dot); each of its tabs is, or isn't, on its own.
      unread: said.some(isNew),
    };
  });
}

/** A session's row. */
function localRow(state: AppState, projects: Project[], statuses: Statuses, { chat, folders, status, ...task }: ReturnType<typeof tasksOf>[number]): LocalRow {
  // Only a project on GitHub has its tasks sent to its team (cloud.ts); any other's, just its maker's. A bot's session never is
  // yet, so none says so.
  const shared = !chat.botId && projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null;
  const history = task.worktreePath ? historyOf(statuses, folders) : [];
  return { kind: "local", ...task, chat, folders, status, group: boardGroupOf(status, chat), key: chat.id, title: chat.title, shared, label: labelOf(state, chat), place: null, history };
}

/** `statuses`, each worktree's; `prs`, GitHub's pull requests by their URL, a teammate's task's own among them (useTeammatePrs). */
export function rowsOf(state: AppState, scope: Scope["kind"], projects: Project[], { statuses, prs }: { statuses: Statuses; prs: ReadonlyMap<string, PullRequestSummary> }): Row[] {
  const placeOf = (projectId: string | null) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // A project's board, its tasks; every project's, all of them.
  const going = goingOf(state);
  const tasks = projects.flatMap((p) => tasksOf(state, p, statuses, going));
  const local = tasks.map((task): Row => ({ ...localRow(state, projects, statuses, task), place: placeOf(task.chat.projectId) }));
  const remote = state.remoteTasks
    .filter((t) => projects.some((p) => p.id === t.projectId))
    .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: boardGroupOf(task.status), status: task.status, at: task.updatedAt, since: task.createdAt, shared: true, label: undefined, place: placeOf(task.projectId), unread: false, history: remoteHistory(task, prs) }));
  // An archived task isn't on the board (Settings has it, to restore). Newest written to first; none dragged.
  return [...local, ...remote].sort((a, b) => b.at - a.at);
}

/** A task's facts at its title bar's right, as its row on the board has them: who made it. */
export function TaskFacts({ state, task }: { state: AppState; task: ThreadInfo }) {
  const person = state.cloud.me?.name ?? task.creator?.name ?? null;
  return (
    <span className="task-facts">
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

export type BoardActions = Pick<ShellActions, "openChat" | "openBesideChat" | "openRemote" | "openPerson" | "openBot" | "newBot" | "runBot" | "removeBot" | "openSettings" | "showProjectInSettings" | "openKanban" | "archiveSession" | "deleteSession" | "remove">;

export type LocalRow = Extract<Row, { kind: "local" }>;

export interface MenuContext {
  /** Its board's state (boardState): a task's chats, all of them, are marked unread. */
  state: AppState;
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
  const menu: MenuEntry[] = [
    project ? { label: "Project settings", read: reachLink, run: () => actions.showProjectInSettings(project.id) } : { label: "Settings", run: actions.openSettings },
  ];
  if (key && !project?.needsSetup) menu.push({ label: "Just me", checked: incognito, run: () => setIncognito(key, !incognito) });
  return { menu, incognito };
}

/**
 * A board: a project's home, or every project's (docs/design.md, The board): what's on it (BoardContent), then the box that
 * makes another session. Right-clicked anywhere but on what's on it or the box, its own menu. Its ⋯ at its title bar's right.
 * Never beside a task's chat: the board is its page.
 */
export function Kanban({ state, scope, justMeFor, suggestions, composer, actions }: { state: AppState; scope: Scope; justMeFor: string | null; suggestions: ReactNode; composer: ReactNode; actions: BoardActions }) {
  const project = scope.kind === "project" ? scope.project : null;
  const projects = useMemo(() => (scope.kind === "all" ? state.projects : [project].filter((p) => p !== null)), [scope.kind, project, state.projects]);
  const scopeKey = `${state.cloud.currentTeam}:${project?.id ?? scope.kind}`;
  const scroll = useBackScroll(scopeKey);
  // A project's own board keeps its worktrees' pull requests and merges fresh.
  const { statuses, prs } = useBoardStatuses(state, projects, project ? STATUS_EVERY : false);
  const { menu, incognito } = useBoardMenu(project, justMeFor, actions);
  const rows = useMemo(() => rowsOf(state, scope.kind, projects, { statuses, prs }), [state, scope.kind, projects, statuses, prs]);
  const { drawer, letGo } = useSessionRows({ state, projects, statuses, actions, from: scope.kind });
  const board = { state, scope: scope.kind, scopeKey, projects, rows, actions, drawer };
  return (
    <div className={clsx("kanban", incognito && "incognito")}>
      <BoardHead project={project} menu={menu} />
      <Find id={`board:${scopeKey}`} region="main" />
      <RightClickMenu entries={project?.needsSetup ? menu : [{ label: "New", submenu: newEntries(projects, actions) }, "separator", ...menu]}>
        <div ref={scroll.ref} className="kanban-scroll" onScroll={scroll.onScroll} onClick={(e) => e.target === e.currentTarget && letGo()}>
          <div className="kanban-tasks">
            <BoardContent {...board} />
            {suggestions}
          </div>
        </div>
      </RightClickMenu>
      {composer}
    </div>
  );
}

const statusesOf = (all: { data?: Statuses | undefined }[]): Statuses => Object.fromEntries(all.flatMap((q) => Object.entries(q.data ?? {})));

/**
 * `projects`' worktrees' statuses, every one's, each row's (not only those a task's page shows: statusFocus); and the pull
 * requests of their shared tasks, as GitHub lists them (useTeammatePrs). Both read again `every` ms, or not.
 */
export function useBoardStatuses(state: AppState, projects: Project[], every: number | false) {
  const statuses = useQueries({ queries: projects.map((p) => ({ ...statusQuery(p.id), queryFn: () => api.getStatus(p.id), refetchInterval: every, refetchOnWindowFocus: true })), combine: statusesOf });
  return { statuses, prs: useTeammatePrs(state, projects, every) };
}

/** A board's title bar, its actions in its ⋯. */
function BoardHead({ project, menu }: { project: Project | null; menu: MenuEntry[] }) {
  return (
    <BoardTitle project={project}>
      <div className="board-tools">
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
          {project ? project.name : "All projects"}
        </span>
      )}
      {children}
    </header>
  );
}
