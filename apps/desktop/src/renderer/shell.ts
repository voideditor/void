import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { flushSync } from "react-dom";
import { byTabOrder } from "../shared/newChat";
import { isSideChat, type AgentThread, type AiSettings, type AppState, type NewProjectKind, type Project, type RepoReviewer, type ThreadInfo, type Worktree } from "../shared/types";
import { api } from "./api";
import { agentKey, NEW_TAB } from "./ChatTabs";
import { useChoose, useConfirm } from "./ConfirmDialog";
import { useConnectGitHub } from "./ConnectGitHub";
import type { Scope } from "./Kanban";
import { madeWith, whenChangesRead } from "./changesFirst";
import { readAhead } from "./chatMessages";
import { draftKey } from "./composerDrafts";
import { agentBeingMade, startMaking } from "./making";
import { returnToBoard } from "./moved";
import { askBox } from "./NewChat";
import { sidebarProjects } from "./openProjects";
import { useRemoteNavigation } from "./remoteReads";
import { aiSettingsKey, chatOriginQuery, copiedStatus, editThread, queryClient, stateKey, statusQuery, useAgentThreads, useAiSettings } from "./queries";
import { readSettings, whenSettingsRead, type SettingsSection } from "./SettingsModal";
import { followLinksWith, type SettingsLink } from "./settingsLinks";
import { useReadFirst, type Nav } from "./readFirst";
import { closedSide, closeSide, noPanes, openChat, sideChatsOf, tabsOf, withChats, withFirstTab, withoutBoard, withoutFolder, withPanes, type Panes } from "./sideTabs";
import { boardTarget, chatsIn, isPlace, projectTarget, type Target } from "./target";
import { report } from "./ui/ErrorPopups";

/** The board's task destination. What's typed and attached in its box is its draft, by that place (composerDrafts.ts). */
export interface Box {
  target: Target;
}

/**
 * What the page shows. A chat being made shows at once as it'll be (making.ts); a project being made, a page of its own at
 * once, quiet until the project takes its place.
 */
export type View =
  | ({ kind: "new" } & Box)
  | { kind: "thread"; threadId: string }
  | { kind: "agent"; projectId: string; thread: AgentThread }
  | { kind: "remote"; taskId: string; chatId: string | null }
  // A bot's page (docs/design.md, A bot), on one of its tabs.
  | { kind: "bot"; projectId: string; botId: string; tab: BotTab }
  | { kind: "making-project"; key: string }
  // All projects defaults to the last project written to. Picking a worktree or attaching a file fixes its target.
  | { kind: "all"; pick?: Target };

export const boxAt = (target: Target): View => ({ kind: "new", target });

/** A bot's page's tabs: the tasks it reviewed; what it checks, as typed. */
export type BotTab = "runs" | "instructions";

/** Each bot's page's tab as it was last on: opened again (its row on its board), it's on that one (docs/design.md, As it was left). */
const botTabs = new Map<string, BotTab>();

/** A bot's page (docs/design.md, A bot), on `tab`: at first, its Runs (the user's call, Dec 22); after, the tab it was last on. */
export function botPage(bot: RepoReviewer, tab: BotTab = botTabs.get(bot.id) ?? "runs"): View {
  botTabs.set(bot.id, tab);
  return { kind: "bot", projectId: bot.projectId, botId: bot.id, tab };
}

/** A task (docs/design.md, A task): its worktree, and the branches its agents work on. */
interface Task {
  projectId: string;
  worktreePath: string;
  branches: Worktree[];
}

/** The task a place is in: for a task's branch, its task. */
function taskAt(project: Project | undefined, place: Target | null): Task | null {
  const worktreePath = place && (project?.worktrees.find((w) => w.path === place.worktreePath)?.task ?? place.worktreePath);
  return project && worktreePath ? { projectId: project.id, worktreePath, branches: project.worktrees.filter((w) => w.task === worktreePath) } : null;
}

/**
 * A chat's task's own chat: an agent's of a task with no worktree, the one it links to; in a repository, its main agent
 * (its first with no role).
 */
export function taskRootOf(state: AppState, chat: ThreadInfo): ThreadInfo {
  const linked = chat.taskId ? state.threads.find((t) => t.id === chat.taskId) : undefined;
  if (linked) return linked;
  const project = state.projects.find((p) => p.id === chat.projectId);
  const task = project?.git ? taskAt(project, chat) : null;
  return (task && chatsIn(state.threads, task.worktreePath).find((t) => !t.role)) || chat;
}

function placeOf(state: AppState, view: View): Target | null {
  switch (view.kind) {
    case "new":
      return view.target;
    case "thread": {
      const chat = state.threads.find((t) => t.id === view.threadId);
      return chat ? { projectId: chat.projectId, worktreePath: chat.worktreePath } : null;
    }
    case "agent":
      return { projectId: view.projectId, worktreePath: view.thread.worktreePath };
    case "remote": {
      const projectId = state.remoteTasks.find((t) => t.id === view.taskId)?.projectId;
      return projectId ? projectTarget(projectId) : null;
    }
    case "bot":
      return projectTarget(view.projectId);
    case "making-project":
    case "all":
      return null;
  }
}

/** Whether `view` is in the project, and at `worktreePath` (or in its task) if it's given (a bot's page, at none). */
export function showing(state: AppState, view: View | null, projectId: string, worktreePath?: string) {
  const where = view && ["new", "thread", "agent", "bot"].includes(view.kind) ? placeOf(state, view) : null;
  if (where?.projectId !== projectId) return false;
  return worktreePath === undefined || where.worktreePath === worktreePath || taskAt(state.projects.find((p) => p.id === projectId), where)?.worktreePath === worktreePath;
}

export interface AgentChat {
  key: string;
  branch: Worktree | null;
  chat: ThreadInfo;
}

/**
 * A task's agents, as its header's tabs have them, oldest first (one merged in from a session of its own, as it joined:
 * byTabOrder); every task's (so any can have more): in its worktree, its chats but its own, and on each of its branches, its
 * chats (its agent, keyed by the branch its × takes; any after, merged in with it, by its own); those linked to its own chat
 * (a task with no worktree's, `task` none). The same chats as its row's (Kanban tasksOf).
 */
function agentsOf(threads: ThreadInfo[], task: Task | null, root: ThreadInfo): AgentChat[] {
  const linked = threads.filter((t) => t.taskId === root.id && !t.archivedAt).map((chat) => ({ key: chat.id, branch: null, chat }));
  const onBranch = (branch: Worktree) => chatsIn(threads, branch.path).map((chat, i) => (i === 0 ? { key: branch.path, branch, chat } : { key: chat.id, branch: null, chat }));
  const inWorktree = task
    ? [...chatsIn(threads, task.worktreePath).filter((t) => t.id !== root.id).map((chat) => ({ key: chat.id, branch: null, chat })), ...task.branches.flatMap(onBranch)]
    : [];
  return [...inWorktree, ...linked].sort((a, b) => byTabOrder(a.chat, b.chat));
}

/** A task's agents' tabs' names (docs/design.md, A task), by their chats: Agent 1, 2… by age. */
export const tabNames = (agents: AgentChat[]): Map<string, string> => new Map(agents.map((a, i) => [a.chat.id, `Agent ${i + 1}`]));

/** A chat's tab's name on its task's page, as its tab has it (Agent 1, 2…): none for a task's own chat, or one in no task. */
export function tabNameOf(state: AppState, chatId: string): string | null {
  const chat = state.threads.find((t) => t.id === chatId);
  const root = chat && taskRootOf(state, chat);
  if (!chat || !root || root.id === chat.id) return null;
  const project = state.projects.find((p) => p.id === chat.projectId);
  return tabNames(agentsOf(state.threads, project?.git ? taskAt(project, chat) : null, root)).get(chat.id) ?? null;
}

/** A box's board: its project's (with a worktree picked in the box, that's the box's); with none, every project's. */
function boardOf(view: View, project: Project | undefined): Scope | null {
  if (view.kind === "all") return { kind: "all" };
  if (view.kind !== "new") return null;
  return project ? { kind: "project", project } : { kind: "all" };
}

/** Every project's board's box's project at first: the one a message was last sent in (a task's, or one sent to it); else the first. */
function lastProject({ threads, projects }: AppState): Target {
  const ready = projects.filter((p) => !p.needsSetup);
  let last: { at: number; projectId: string | null } = { at: 0, projectId: ready.at(0)?.id ?? null };
  for (const thread of threads) {
    if (thread.sentAt > last.at && ready.some((p) => p.id === thread.projectId)) last = { at: thread.sentAt, projectId: thread.projectId };
  }
  return boardTarget(ready, last.projectId);
}

/** A board's box: on every project's board, in the project picked in it, at first the one last written to. */
export function boxOf(state: AppState, view: View): Box | null {
  if (view.kind !== "all") return view.kind === "new" ? view : null;
  // Keep the project picked only while it belongs to the team shown: its board's place, as last picked there. What's typed
  // and attached in the box is that place's draft (composerDrafts.ts).
  const { pick } = view;
  if (pick && (pick.projectId === null || state.projects.some((p) => p.id === pick.projectId && !p.needsSetup))) return { target: boardTarget(state.projects, pick.projectId) };
  return { target: lastProject(state) };
}

/** A task's PR reviewers' reviews of its commits, newest first (its column's Background tab lists them). */
function reviewsOf(state: AppState, task: Task | null) {
  return { reviewRuns: task ? state.reviewRuns.filter((r) => r.task === task.worktreePath).reverse() : [] };
}

/**
 * What a page shows, and where: its chat, its place and its task (docs/design.md, A task), the task's agents (null outside
 * a task's chats); its board and box (and the project its Just me is for), and the board it goes back to.
 */
function locate(state: AppState, view: View) {
  const at = placeOf(state, view);
  const project = state.projects.find((p) => p.id === at?.projectId);
  // A worktree's task, in a repository; any other's, its own chat's (taskRoot).
  const task = project?.git ? taskAt(project, at) : null;
  const thread = view.kind === "thread" ? state.threads.find((t) => t.id === view.threadId) : undefined;
  const taskRoot = thread && taskRootOf(state, thread);
  const board = boardOf(view, project);
  // Where the page is, for the sidebar: its board, or the project of the task (or chat) it shows.
  const here: Scope | null = board ?? (project ? { kind: "project", project } : null);
  const box = boxOf(state, view);
  return {
    thread, at, task, taskRoot, board, here, box, justMeFor: board?.kind === "project" ? board.project.id : board?.kind ?? null, back: view.kind === "new" ? null : project,
    agentChats: taskRoot ? agentsOf(state.threads, task, taskRoot) : null,
    ...reviewsOf(state, task),
    // A bot's page is in its project, at no place with chats: ⌃Tab goes from it to its board's box, not into a chat there.
    atPlace: view.kind === "new" ? isPlace(view.target, state.projects) : view.kind !== "bot",
    cwd: folderOf(at, thread, project),
  };
}

/**
 * The column's folder (its changes', files', CI's and terminal's): the chat shown's (a new worktree's repository's checkout);
 * none without a folder, or while a chat's own worktree (an agent's branch) is being made.
 */
function folderOf(at: Target | null, thread: ThreadInfo | undefined, project: Project | undefined): string | null {
  if (thread?.making && (thread.worktreePath === null || thread.role === "agent")) return null;
  return at?.worktreePath ?? project?.path ?? null;
}

/**
 * The chat shown (an agent's as last found, so a new name or new messages show), its key, and its column's: its own (each of
 * a task's tabs has its own: docs/design.md, The side column), or the boards'.
 */
function shownOf(view: View, { thread }: ReturnType<typeof locate>, agentThreads: AgentThread[]) {
  const agentThread = view.kind === "agent" ? (agentThreads.find((t) => t.agent === view.thread.agent && t.id === view.thread.id) ?? view.thread) : undefined;
  const shownKey = thread?.id ?? (agentThread ? agentKey(agentThread) : null);
  return { agentThread, shownKey, shownTab: shownKey ?? (view.kind === "new" ? NEW_TAB : null), sideKey: shownKey ?? NEW_TAB };
}

export type AllBoard = Extract<View, { kind: "all" }>;
type Board = Extract<View, { kind: "new" | "all" }>;

/** A board, or none picked yet (the first project's): where Back has nowhere to go, and the way back starts again. */
const isBoard = (view: View | null): view is Board | null => view === null || view.kind === "new" || view.kind === "all";

/** All projects' board while it's the last board shown (none once another board is): a page opened from it goes back to it. */
function lastAll(view: View | null, was: AllBoard | null): AllBoard | null {
  if (view?.kind === "all") return view;
  return view === null || view.kind === "new" ? null : was;
}

/**
 * The view picked (none till one is); All projects' board if that's the board pages were last opened from; the way back
 * (`trail`): each page a link on it opened the next from (a bot's Runs, a run's task's page), oldest first, as they were
 * left (on the tab they had), till a board shows; and the page Back last left (`ahead`), which ⌘→ shows again: gone once
 * anything else is shown, as a browser's forward is.
 */
function useNav(nav: Nav, setNav: (change: (was: Nav) => Nav) => void) {
  /** A view shown: a board starts the way back again; any other (a tab of the page shown, a page its board opened) keeps it. */
  const setView = useCallback(
    (next: SetStateAction<View | null>) =>
      setNav((was) => {
        const view = typeof next === "function" ? next(was.view) : next;
        return view === was.view ? was : { view, allBoard: lastAll(view, was.allBoard), trail: isBoard(view) ? [] : was.trail, ahead: null };
      }),
    [setNav],
  );
  /** A page a link on the page shown opens: Back comes back to the page it was on, on the tab it had. */
  const openFrom = useCallback((view: View) => setNav((was) => ({ view, allBoard: lastAll(view, was.allBoard), trail: isBoard(was.view) ? [] : [...was.trail, was.view], ahead: null })), [setNav]);
  /** Back to the way back's page `at` (those after it gone with it), the page it leaves kept for ⌘→. */
  const backTo = useCallback(
    (at: number) =>
      setNav((was) => {
        const view = was.trail[at];
        return view ? { view, allBoard: lastAll(view, was.allBoard), trail: was.trail.slice(0, at), ahead: was.view } : was;
      }),
    [setNav],
  );
  const setAhead = useCallback((left: View) => setNav((was) => ({ ...was, ahead: left })), [setNav]);
  return { chosenView: nav.view, allBoard: nav.allBoard, trail: nav.trail, ahead: nav.ahead, setView, openFrom, backTo, setAhead };
}

/** A page's title, as its title bar has it (a task's, a bot's name, a shared task's); null once it's gone. */
function pageTitle(state: AppState, view: View): string | null {
  switch (view.kind) {
    case "thread": {
      const chat = state.threads.find((t) => t.id === view.threadId);
      return chat ? taskRootOf(state, chat).title : null;
    }
    case "agent":
      return view.thread.title;
    case "bot":
      return state.repoReviewers.find((r) => r.id === view.botId)?.name ?? null;
    case "remote":
      return state.remoteTasks.find((t) => t.id === view.taskId)?.title ?? null;
    case "new":
    case "all":
    case "making-project":
      return null;
  }
}

/** Where a page's Back goes before its board: the last page on the way back that's still there (`at`), and its title. */
function behindOf(state: AppState, view: View, trail: View[]): { at: number; name: string } | null {
  if (isBoard(view)) return null;
  for (const [at, page] of [...trail.entries()].reverse()) {
    const name = pageTitle(state, page);
    if (name !== null) return { at, name };
  }
  return null;
}

/**
 * What's shown of the view picked: none picked, the first project's board (with no projects, every project's); a bot's page
 * once the bot's gone, its project's board.
 */
function useShownView(chosen: View | null, state: AppState, listed: Project[]): View {
  const botGone = chosen?.kind === "bot" && !state.repoReviewers.some((r) => r.id === chosen.botId);
  const projectGone = chosen?.kind === "new" && chosen.target.projectId !== null && !state.projects.some((p) => p.id === chosen.target.projectId);
  const shown = botGone || projectGone ? null : chosen;
  const fallback = botGone ? chosen.projectId : listed.at(0)?.id;
  // Keep the same view through state refreshes: a review bot opens only if its board is still showing.
  const { projectId, worktreePath, baseBranch } = !shown && fallback ? boardTarget(state.projects, fallback) : projectTarget(null);
  return useMemo((): View => shown ?? (projectId ? boxAt({ projectId, worktreePath, ...(baseBranch && { baseBranch }) }) : { kind: "all" }), [shown, projectId, worktreePath, baseBranch]);
}

function useShellState(state: AppState) {
  const shownNow = useReadFirst(state);
  const { chosenView, allBoard, trail, ahead, setView, openFrom, backTo, setAhead } = useNav(shownNow.nav, shownNow.setNav);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The section Settings shows; or a link followed, till it's shown (then its section).
  const [settingsSection, setSettingsSection] = useState<SettingsSection | SettingsLink>("account");
  // Invite people…'s dialog, open.
  const [inviting, setInviting] = useState(false);
  // ⌘K's search of the chats, open (ChatSearch).
  const [searching, setSearching] = useState(false);
  const [requestToShow, setRequestToShow] = useState<{ id: string }>();
  const [projectSettingsFor, setProjectSettingsFor] = useState<string | null>(null);
  // Don't reopen a removed project's settings if that project becomes available later.
  if (projectSettingsFor && !state.projects.some((p) => p.id === projectSettingsFor)) setProjectSettingsFor(null);
  // The project a new bot's onboarding is open for (BotOnboard's NewBotOnboard).
  const [newBotFor, setNewBotFor] = useState<string | null>(null);
  const [makingProjects, setMakingProjects] = useState<{ key: string; name: string }[]>([]);
  // A new project's kind, while its name's asked for in the sidebar's list; and the box it was asked from (its project picker's), whose
  // words go with it.
  const [naming, setNaming] = useState<{ kind: NewProjectKind; from?: Box | undefined } | null>(null);
  /** Each tab's column beside its chat, by sideKey; NEW_TAB's, the boards' (it goes with the chat a box starts). */
  const { sides, setSides } = shownNow;
  /** The places a box was on (by draftKey), till its chat's sent or it's moved: a board shown again shows its box as it was. */
  const [boxPlaces, setBoxPlaces] = useState<ReadonlySet<string>>(() => new Set());
  // Start at the first visible project. An empty sidebar opens All projects with its project picker.
  const listedProjects = useMemo(() => sidebarProjects(state), [state]);
  const view = useShownView(chosenView, state, listedProjects);
  // Track the last drawn view and chats for sessions being made and side columns changed later.
  const viewNow = useRef(view);
  const threadsNow = useRef(state.threads);
  useLayoutEffect(() => {
    viewNow.current = view;
    threadsNow.current = state.threads;
  });
  const located = useMemo(() => locate(state, view), [state, view]);
  const remote = useRemoteNavigation(state, located.board, view, { setView, openFrom });
  // The page Back goes back to, if a link on one opened this one.
  const behind = useMemo(() => behindOf(state, view, trail), [state, view, trail]);
  const { agentThread, shownKey, shownTab, sideKey } = shownOf(view, located, useAgentThreads(located.at?.projectId ?? null));
  // Each chat's column starts hidden, with no tabs (its changes open it: changesFirst).
  const side = sides[sideKey] ?? closedSide;
  // Its side chats are always among its tabs (docs/design.md, The side column).
  const sideChats = useMemo(() => sideChatsOf(state.threads, sideKey), [state.threads, sideKey]);
  const panes = useMemo(() => {
    const tabs = withChats(side.panes, sideChats);
    const placed = withoutBoard(tabs);
    return located.cwd === null && !located.thread?.making ? withoutFolder(placed) : placed;
  }, [side.panes, sideChats, located.cwd, located.thread?.making]);
  /** Tabs' keys in the order they were shown, latest last (a box's too): where deleting the one shown goes back to. */
  const shownBefore = useRef<string[]>([]);
  useEffect(() => {
    if (shownTab) shownBefore.current = [...shownBefore.current.filter((key) => key !== shownTab), shownTab];
  }, [shownTab]);
  const dialogs = { settingsOpen, setSettingsOpen, settingsSection, setSettingsSection, inviting, setInviting, searching, setSearching, projectSettingsFor, setProjectSettingsFor, newBotFor, setNewBotFor };
  const shown = { view, setView, openFrom, behind, backTo, allBoard, ahead, setAhead, viewNow, ...located, agentThread, shownKey, shownBefore, makingProjects, setMakingProjects, naming, setNaming, boxPlaces, setBoxPlaces };
  return { state, listedProjects, ...dialogs, ...shown, ...remote, requestToShow, setRequestToShow, sides, setSides, sideKey, sideChats, sideSize: side.size, threadsNow, panes, sideShown: side.open && panes.side.length > 0 };
}

type ShellState = ReturnType<typeof useShellState>;

function sideColumn(s: ShellState) {
  /**
   * A column changed (the shown tab's, unless `key`): its tabs (`change`, given them as they show, its side chats among them),
   * and shown or hidden (`open`); as it was, it's the same.
   */
  const updatePanes = (change: (panes: Panes) => Panes, key = s.sideKey, open?: boolean) =>
    s.setSides((all) => {
      const shown = key === s.sideKey;
      const first = all[key] ?? { ...closedSide, offScreen: !shown };
      // Changed where it's shown, it's no longer changed off screen alone.
      const { offScreen: _, ...onScreen } = first;
      const was = shown ? onScreen : first;
      const next = withPanes(was, change(withChats(was.panes, sideChatsOf(s.threadsNow.current, key))), open);
      return next.open === was.open && next.panes === was.panes ? all : { ...all, [key]: next };
    });
  const openBeside = (change: (panes: Panes) => Panes, key = s.sideKey) => updatePanes(change, key, true);
  const hideSide = () => updatePanes((p) => p, s.sideKey, false);
  const toggleSide = () => (s.sideShown ? hideSide() : openBeside((p) => withFirstTab(s.cwd === null ? withoutFolder(p) : p)));
  const closeSideTab = (key: string) => {
    const tab = tabsOf(s.panes).find((t) => t.key === key);
    if (tab?.kind === "browser") void api.browserClose(tab.id);
    // A side chat's closed as a chat is: Settings › Closed chats has it.
    if (tab?.kind === "chat") editThread(tab.id, () => api.archiveThread(tab.id, true), (t) => ({ ...t, archivedAt: Date.now() }));
    updatePanes((p) => closeSide(p, key));
  };
  /** The shown column's width, dragged: its tab's own from then on (a percent of the chat's row). */
  const sizeSide = (size: number) =>
    s.setSides((all) => {
      const was = all[s.sideKey] ?? closedSide;
      return was.size === size ? all : { ...all, [s.sideKey]: { ...was, size } };
    });
  return { updatePanes, openBeside, hideSide, toggleSide, closeSideTab, sizeSide };
}

function pages(s: ShellState, { updatePanes, openBeside }: ReturnType<typeof sideColumn>) {
  const markBox = (target: Target, on: boolean) =>
    s.setBoxPlaces((all) => {
      const key = draftKey(target);
      if (all.has(key) === on) return all;
      return on ? new Set([...all, key]) : new Set([...all].filter((k) => k !== key));
    });
  const startNew = (target: Target) => {
    updatePanes(() => noPanes, NEW_TAB);
    markBox(target, true);
    s.setView(boxAt(target));
  };
  /** A chat shown; a side chat, its chat, its column open on it (docs/design.md, A side chat); and what else it changes (`alongside`). */
  const openThread = (threadId: string, alongside?: () => void) => {
    alongside?.();
    const beside = s.state.threads.find((t) => t.id === threadId)?.sideOf;
    if (beside) openBeside((p) => openChat(p, threadId), beside);
    s.setView({ kind: "thread", threadId: beside ?? threadId });
  };
  /**
   * A chat picked (its tab, ⌃Tab, a task's row): shown once what its column opens with the first time is read (whenChangesRead),
   * in one frame with what else picking it changes (`alongside`: its project opened out in the sidebar, say).
   */
  const pickThread = (threadId: string, alongside?: () => void) => {
    const chat = s.state.threads.find((t) => t.id === threadId);
    if (!chat) return openThread(threadId, alongside);
    // Its messages read as its changes are, not one after the other (else they're read at once as it's shown: useReadFirst).
    readAhead(threadId);
    whenChangesRead(chat, () => openThread(threadId, alongside), !((chat.sideOf ?? threadId) in s.sides));
  };
  const showBoard = (target: Target) => (s.boxPlaces.has(draftKey(target)) ? s.setView(boxAt(target)) : startNew(target));
  /** A project's board (none: All projects), its box making a Session, focused, folded or out as it was (the user's call, Dec 17). */
  const newTaskIn = (projectId: string | undefined) => {
    askBox("run", projectId);
    // Keep the current board's worktree and attachments when focusing its own composer.
    if (s.board?.kind === "project" && s.board.project.id === projectId) return;
    if (projectId) showBoard(boardTarget(s.state.projects, projectId));
    else s.setView({ kind: "all" });
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".kanban .new-chat textarea")?.focus());
  };
  /** + New and ⌘N focus the session composer on the current board or the first available project. */
  const newTask = () => newTaskIn(s.at?.projectId ?? s.listedProjects.at(0)?.id);
  /**
   * Where a page's Back goes (as ⌘W does, and ⌘← with its box empty): the page a link on it opened this one from, if one
   * did; else All projects if it was opened from there, else its board; the page it leaves kept for ⌘→. A breadcrumb
   * goes straight to the named board. Either way, reveal the row for the page, even from one of its agent tabs.
   */
  const goBack = (crumb?: Scope["kind"]) => {
    if (!crumb && s.behind) return s.backTo(s.behind.at);
    if (!s.back) return;
    const target = boardTarget(s.state.projects, s.back.id);
    returnToBoard(s.view, s.taskRoot?.id, () => crumb !== "project" && s.allBoard ? s.setView(s.allBoard) : showBoard(target));
    if (!crumb) s.setAhead(s.view);
  };
  /** ⌘→ with the board's box empty: the page Back left, again. */
  const goForward = () => {
    if (s.ahead?.kind === "remote") return s.openRemote(s.ahead.taskId, s.ahead.chatId);
    if (s.ahead) s.setView(s.ahead);
  };
  /** The place's tabs, oldest first: its open chats (and the shown one, closed or not), and the agent's chat shown. */
  const placeTabs = () => {
    const { at, agentThread } = s;
    if (!at || !s.atPlace) return [];
    const chats = s.state.threads.filter((t) => t.projectId === at.projectId && t.worktreePath === at.worktreePath && !isSideChat(t) && (!t.archivedAt || t.id === s.shownKey));
    const agent = agentThread ? [{ key: agentKey(agentThread), chat: null, at: agentThread.createdAt }] : [];
    return [...chats.map((chat) => ({ key: chat.id, chat, at: chat.createdAt })), ...agent].sort((a, b) => a.at - b.at);
  };
  return {
    markBox, startNew, openThread, pickThread, goBack, goForward, newTask, newTaskIn,
    /** The chat shown, deleted: the place's tab shown before it, else its neighbor, else its project's board. */
    leaveChat: (threadId: string) => {
      if (threadId !== s.shownKey || !s.at || !s.atPlace) return;
      const tabs = placeTabs();
      const i = tabs.findIndex((t) => t.key === threadId);
      const rest = tabs.filter((t) => t.key !== threadId);
      const before = [...s.shownBefore.current].reverse().find((key) => rest.some((t) => t.key === key));
      const next = rest.find((t) => t.key === before) ?? rest.at(i) ?? rest.at(i - 1);
      if (next?.chat) openThread(next.chat.id);
      else startNew(boardTarget(s.state.projects, s.at.projectId));
    },
    /**
     * ⌃Tab and ⌃⇧Tab: the task's tab after or before the one shown, as its header has them, around: past its last, its first
     * (never out of the task). A chat with no tab of its own (a branch's later one) is where its task's own tab is.
     */
    openNeighbor: (step: 1 | -1) => {
      if (!s.taskRoot || !s.agentChats) return;
      const chats = [s.taskRoot, ...s.agentChats.map((a) => a.chat)];
      const next = chats.at((Math.max(0, chats.findIndex((c) => c.id === s.shownKey)) + step) % chats.length);
      if (next && next.id !== s.shownKey) pickThread(next.id);
    },
    addAgent: () => addAgent(s, openThread),
  };
}

/**
 * Any task's +: by its worktree (a task with none, by its own chat), its tab and chat at once, as they'll be saved
 * (making.ts), in the task's worktree till its own branch is made. If it can't be made, its task's own chat again.
 */
function addAgent(s: ShellState, openThread: (threadId: string) => void) {
  const of = s.task?.worktreePath ?? s.taskRoot?.id;
  const manager = s.taskRoot ?? (s.task ? chatsIn(s.state.threads, s.task.worktreePath).find((t) => !t.role) : undefined);
  if (!of || !manager) return;
  const ai = queryClient.getQueryData<AiSettings>(aiSettingsKey);
  const agent = agentBeingMade(s.state, manager, crypto.randomUUID(), { origin: queryClient.getQueryData(chatOriginQuery.queryKey), ai });
  const done = startMaking(agent);
  // What it's made with (its task's changes, copied) doesn't open its column once its branch is made, the chat moved over
  // then; what it changes after does (useChangesFirst).
  const born = copiedStatus(agent.projectId ? queryClient.getQueryData(statusQuery(agent.projectId).queryKey)?.[of] : undefined);
  if (born) madeWith(agent.id, { added: born.added, removed: born.removed });
  openThread(agent.id);
  api.createAgent(of, agent.id).then(
    ({ state: next }) => {
      queryClient.setQueryData(stateKey, next);
      done(true);
      // Its branch's lines read now, not at the next poll (one going since before it was made, without them, cancelled): till
      // then its tab has none (taskTabs.ts).
      if (agent.projectId) void queryClient.refetchQueries({ queryKey: statusQuery(agent.projectId).queryKey, exact: true });
    },
    (err: unknown) => {
      const shown = s.viewNow.current;
      if (shown.kind === "thread" && shown.threadId === agent.id) flushSync(() => openThread(manager.id));
      done(false);
      report(err);
    },
  );
}

/**
 * Settings, open at what `link` points at (docs/design.md, Lit), Invite people… shut (its New team leads there): once it's
 * read, as its row in the sidebar opens it (read as the link's reached: reachLink).
 */
const settingsAt = (s: ShellState) => (link: SettingsLink) =>
  whenSettingsRead(() => {
    s.setInviting(false);
    s.setSettingsSection(link);
    s.setSettingsOpen(true);
  });

export function useShell(state: AppState) {
  const s = useShellState(state);
  const side = sideColumn(s);
  const toSettings = settingsAt(s);
  // An error popup's words that send the user to Settings (settingsWordsIn) go there as the page's links do.
  useEffect(() => followLinksWith(toSettings, () => void readSettings()));
  return { ...s, ...side, ...pages(s, side), settingsAt: toSettings, confirm: useConfirm(), choose: useChoose(), connectGitHub: useConnectGitHub(), aiSettings: useAiSettings() };
}

export type Shell = ReturnType<typeof useShell>;
