import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { House } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { boardGroupOf, taskStatus } from "../shared/kanban";
import { isSideChat, type AppState, type Bot, type Project, type PullRequestSummary, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { BoardContent, newEntries } from "./BoardContent";
import { Find } from "./find/FindBar";
import { setIncognito, useIncognito } from "./incognito";
import { labelOf } from "./labels";
import { useBackScroll } from "./moved";
import { NameInput } from "./NameInput";
import { renameProject, STATUS_EVERY, statusQuery } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { reachLink } from "./settingsLinks";
import type { ShellActions } from "./shellActions";
import { chatsIn } from "./target";
import { historyOf, remoteHistory, useTeammatePrs, type Row } from "./TaskRow";
import { Avatar, BotAvatar } from "./ui/Avatar";

export type Scope = { kind: "project"; project: Project } | { kind: "all" };

export type Statuses = Record<string, WorktreeStatus>;

const isChats = (chats: ThreadInfo[]): chats is [ThreadInfo, ...ThreadInfo[]] => chats.length > 0;

/** A quit may have cut off a different agent from the one the task normally opens. */
function interruptedChat(chat: ThreadInfo, chats: ThreadInfo[], replying: ReadonlySet<string>) {
  if (chat.doneAt !== undefined || chat.canceledAt) return;
  return chats.find((t) => t.stopped?.by === "quit" && !replying.has(t.id));
}

/** A session's chats, its own first, and where it works. */
type Group = { chats: [ThreadInfo, ...ThreadInfo[]]; worktreePath: string | null };

/** Which of `chats` are at work: replying, or with something going in the background. */
function busyOf(state: AppState, chats: ThreadInfo[]) {
  // A chat stopped is idle from the frame it's stopped, not once its agent's ended its turn (ThreadView).
  const replying = new Set(state.replying.filter((id) => !state.stopping.includes(id)));
  const background = new Set(chats.flatMap((t) => (state.work[t.id]?.some((w) => w.background && w.endedAt === null) ? [t.id] : [])));
  return { replying, background };
}

/** What a session's chats are doing, taken together: what its row says. */
function taskOf(state: AppState, statuses: Statuses, busy: ReturnType<typeof busyOf>, { chats, worktreePath }: Group) {
  // Its main agent: its first chat with no role.
  const chat = chats.find((t) => !t.role) ?? chats[0];
  const activity = { ...busy, requests: state.requests, subagents: state.subagents, merge: worktreePath === null ? undefined : statuses[worktreePath]?.merge };
  const status = taskStatus(chats, activity);
  // Open a question first, then a teammate's request, then a chat interrupted by a quit.
  const request = state.teammateRequests.find((r) => chats.some((t) => t.id === r.chatId));
  const interrupted = interruptedChat(chat, chats, busy.replying);
  const waiting = (request || interrupted) && status === "needs_you" ? chats.find((t) => taskStatus([t], activity) === "needs_you") : undefined;
  return {
    chat,
    worktreePath,
    attentionId: waiting?.id ?? request?.chatId,
    interruptedId: interrupted?.id,
    status: request ? "needs_you" as const : status,
    // When you last wrote to it (its own chats, not its agents'), what its row says and the board's ordered by.
    at: Math.max(...chats.filter((t) => !t.role || t === chat).map((t) => t.sentAt || t.startedAt || t.createdAt)),
    since: chat.startedAt ?? chat.createdAt,
    // Its agents finished since any of its chats was last shown: new to you (its row's blue dot).
    unread: Math.max(...chats.map((t) => t.finishedAt ?? 0)) > Math.max(...chats.map((t) => t.seenAt ?? 0)),
  };
}

/**
 * A project's tasks. In a repository, a task is a worktree the app made (not a task's branch): its chats and its branches'
 * agents'. Elsewhere, and for a chat without a folder, each chat, with the agents linked to it.
 */
function tasksOf(state: AppState, project: Project, statuses: Statuses) {
  const open = state.threads.filter((t) => t.projectId === project.id && !t.archivedAt);
  const worktrees = project.path && project.git ? project.worktrees : null;
  // Those not in a worktree of the project's: each a task, its agents with it (linked to its own chat).
  const loose = open.filter((t) => !worktrees || t.worktreePath === null);
  const ownTask = (t: ThreadInfo) => !t.taskId || !loose.some((r) => r.id === t.taskId);
  const groups: Group[] = [
    ...loose.filter(ownTask).map((t) => ({ chats: [t, ...loose.filter((a) => a.taskId === t.id)] satisfies Group["chats"], worktreePath: t.worktreePath })),
    ...(worktrees ?? []).flatMap((w) => {
      const own = chatsIn(open, w.path);
      const branches = worktrees?.filter((b) => b.task === w.path).flatMap((b) => chatsIn(open, b.path)) ?? [];
      return w.task || !isChats(own) ? [] : [{ chats: [...own, ...branches] satisfies Group["chats"], worktreePath: w.path }];
    }),
  ];
  const busy = busyOf(state, open);
  return groups.map((group) => taskOf(state, statuses, busy, group));
}

/** A session's row. */
function localRow(state: AppState, projects: Project[], statuses: Statuses, { chat, worktreePath, status, ...task }: ReturnType<typeof taskOf>): LocalRow {
  // Only a project on GitHub has its tasks sent to its team (cloud.ts); any other's, just its maker's. A bot's session never is
  // yet, so none says so.
  const shared = !chat.botId && projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null;
  const history = worktreePath ? historyOf(projects, statuses, worktreePath) : [];
  return { kind: "local", ...task, chat, worktreePath, status, group: boardGroupOf(status, chat), key: chat.id, title: chat.title, shared, label: labelOf(state, chat), place: null, history };
}

/** A bot's sessions (docs/design.md, A bot), its own and the agents that one has started: each a row of its own, saying only what its own chat does. */
export function chatRows(state: AppState, statuses: Statuses, chats: ThreadInfo[]): LocalRow[] {
  const busy = busyOf(state, chats);
  // In no project's worktrees, a chat's pull requests are its own branch's alone.
  return chats.map((chat) => localRow(state, [], statuses, taskOf(state, statuses, busy, { chats: [chat], worktreePath: chat.worktreePath })));
}

/** `statuses`, each worktree's; `prs`, GitHub's pull requests by their URL, a teammate's task's own among them (useTeammatePrs). */
export function rowsOf(state: AppState, scope: Scope["kind"], projects: Project[], { statuses, prs }: { statuses: Statuses; prs: ReadonlyMap<string, PullRequestSummary> }): Row[] {
  const placeOf = (projectId: string | null) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // A project's board, its tasks; every project's, all of them.
  const tasks = projects.flatMap((p) => tasksOf(state, p, statuses));
  const local = tasks.map((task): Row => ({ ...localRow(state, projects, statuses, task), place: placeOf(task.chat.projectId) }));
  const remote = state.remoteTasks
    .filter((t) => projects.some((p) => p.id === t.projectId))
    .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: boardGroupOf(task.status), status: task.status, at: task.updatedAt, since: task.createdAt, shared: true, label: undefined, place: placeOf(task.projectId), unread: false, history: remoteHistory(task, prs) }));
  // An archived task isn't on the board (Settings has it, to restore). Newest written to first; none dragged.
  return [...local, ...remote].sort((a, b) => b.at - a.at);
}

/** A task's facts at its title bar's right: who made it; a bot's session's, its bot, which opens its page. */
export function TaskFacts({ state, task, onBot }: { state: AppState; task: ThreadInfo; onBot: (bot: Bot) => void }) {
  const bot = state.bots.find((b) => b.id === task.botId);
  const person = state.cloud.me?.name ?? task.creator?.name ?? null;
  return (
    <span className="task-facts">
      {bot && (
        <button type="button" className="pill" aria-label="Bot" onClick={() => onBot(bot)}>
          <BotAvatar id={bot.id} />
          <span className="pill-label">{bot.name}</span>
        </button>
      )}
      {!bot && person && (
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

export type BoardActions = Pick<ShellActions, "openChat" | "openBesideChat" | "openRemote" | "openPerson" | "openBot" | "newBot" | "runBot" | "removeBot" | "openReviewer" | "newReviewer" | "removeReviewer" | "openSettings" | "showProjectInSettings" | "openKanban" | "archiveWorktree" | "deleteWorktree" | "remove">;

export type LocalRow = Extract<Row, { kind: "local" }>;

export interface MenuContext {
  /** Its board's state (boardState): a task's chats, all of them, are marked unread. */
  state: AppState;
  projects: Project[];
  statuses: Statuses;
  actions: BoardActions;
  openIn: (target: string) => MenuEntry;
  /** Its name typed over, in the row the menu's of. */
  rename: () => void;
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
  const board = { state, scope: scope.kind, scopeKey, projects, rows, actions };
  return (
    <div className={clsx("kanban", incognito && "incognito")}>
      <BoardHead project={project} menu={menu} />
      <Find id={`board:${scopeKey}`} region="main" />
      <RightClickMenu entries={project?.needsSetup ? menu : [{ label: "New", submenu: newEntries(projects, actions) }, "separator", ...menu]}>
        <div ref={scroll.ref} className="kanban-scroll" onScroll={scroll.onScroll}>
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

/**
 * A board's title bar: its icon, a home (`House`, every board's: a project's, All projects', No project's), where a
 * page under it has Back's arrow, so its name stays put between them (.title-mark); its name (a project's renamed in place, double-clicked);
 * at its right, its tools (`children`).
 */
function BoardTitle({ project, children }: { project: Project | null; children: ReactNode }) {
  const [renaming, setRenaming] = useState(false);
  return (
    <header className="bar board-bar page-title">
      <House size={16} className="title-mark" aria-hidden />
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
        <span className="bar-title board-title" onDoubleClick={() => project && setRenaming(true)}>
          {project ? project.name : "All projects"}
        </span>
      )}
      {children}
    </header>
  );
}
