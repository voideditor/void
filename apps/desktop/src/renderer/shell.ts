import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { agentsUnder, isAgent, lookup, sessionIdOf } from "../shared/sessions";
import { isSideChat, type AgentThread, type AiSettings, type AppState, type NewProjectKind, type Project, type RepoReviewer, type ThreadInfo } from "../shared/types";
import { api } from "./api";
import { agentKey, NEW_TAB } from "./ChatTabs";
import { useChoose, useConfirm } from "./ConfirmDialog";
import { useConnectGitHub } from "./ConnectGitHub";
import type { Scope } from "./Kanban";
import { draftKey } from "./composerDrafts";
import { agentBeingMade, startMaking } from "./making";
import { WORDS } from "./MessageField";
import { returnToBoard, whenDrawn } from "./moved";
import { askBox } from "./NewChat";
import { sidebarProjects } from "./openProjects";
import { usePageHistory, type Way } from "./pageHistory";
import { useRemoteNavigation } from "./remoteReads";
import { aiSettingsKey, chatOriginQuery, editThread, putState, queryClient, statusQuery, useAgentThreads, useAiSettings } from "./queries";
import { readSettings, whenSettingsRead, type SettingsSection } from "./SettingsModal";
import { followLinksWith, type SettingsLink } from "./settingsLinks";
import { useReadFirst } from "./readFirst";
import { closedSide, closeSide, noPanes, openChat, sideChatsOf, tabsOf, withChats, withFirstTab, withoutBoard, withoutFolder, withPanes, type Panes } from "./sideTabs";
import { boardTarget, chatsIn, isPlace, projectTarget, type Target } from "./target";
import { report } from "./ui/ErrorPopups";
import { lightTab } from "./ui/light";
import { userInChat, userWent } from "./userAt";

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
  // A chat, on the tab bar it was picked on (`page`, that bar's own chat: picking a tab never changes its bar, the user's call,
  // Dec 24: "it should just switch to that tab without changing the main selected thing"); opened anywhere else, on its own (pageOf).
  | { kind: "thread"; threadId: string; page?: string }
  | { kind: "agent"; projectId: string; thread: AgentThread }
  | { kind: "remote"; taskId: string; chatId: string | null }
  // A bot's page (docs/design.md, A bot), on one of its tabs.
  | { kind: "bot"; projectId: string; botId: string; tab: BotTab }
  | { kind: "making-project"; key: string }
  // All projects defaults to the last project written to. Picking a worktree or attaching a file fixes its target.
  | { kind: "all"; pick?: Target };

export const boxAt = (target: Target): View => ({ kind: "new", target });

/** A bot's page's tabs: the tasks it reviewed; what it checks, as typed. */
export type BotTab = "runs" | "instructions" | "learnings";

/** Each bot's page's tab as it was last on: opened again (its row on its board), it's on that one (docs/design.md, As it was left). */
const botTabs = new Map<string, BotTab>();

/** A bot's page (docs/design.md, A bot), on `tab`: at first, its Runs (the user's call, Dec 22); after, the tab it was last on. */
export function botPage(bot: RepoReviewer, tab: BotTab = botTabs.get(bot.id) ?? "runs"): View {
  botTabs.set(bot.id, tab);
  return { kind: "bot", projectId: bot.projectId, botId: bot.id, tab };
}

/** A session's place in a repository (docs/design.md, A task): its project, and where its own chat works. */
interface Task {
  projectId: string;
  worktreePath: string;
}

/**
 * A chat's session's own chat, by its link (shared/sessions.ts: a tab's session's, a side chat's chat's), wherever it works;
 * a session's own chat, itself.
 */
export function taskRootOf(state: AppState, chat: ThreadInfo): ThreadInfo {
  const byId = lookup(state.threads);
  return byId(sessionIdOf(chat, byId)) ?? chat;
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

/** Whether `view` is in the project, and at `worktreePath` (or its session's own chat is) if it's given (a bot's page, at none). */
export function showing(state: AppState, view: View | null, projectId: string, worktreePath?: string) {
  const where = view && ["new", "thread", "agent", "bot"].includes(view.kind) ? placeOf(state, view) : null;
  if (where?.projectId !== projectId) return false;
  if (worktreePath === undefined || where.worktreePath === worktreePath) return true;
  const shown = view?.kind === "thread" ? state.threads.find((t) => t.id === view.threadId) : undefined;
  return !!shown && taskRootOf(state, shown).worktreePath === worktreePath;
}

export interface AgentChat {
  key: string;
  chat: ThreadInfo;
}

/**
 * The chat whose tab bar `chat`'s shown on, opened anywhere but on a tab of the bar shown (which keeps that bar: View's `page`):
 * its own, its tab first, the agents directly under it after it, its row the one marked in the sidebar (docs/design.md, A task;
 * the user's calls, Dec 24: "tabs should show direct children results"; "the selected thing should mean that it's viewing that
 * selected agent as first tab and other direct children agents as other tabs"). A side chat's, its chat's.
 */
export function pageOf(state: AppState, chat: ThreadInfo): ThreadInfo {
  const over = chat.role === "side" ? state.threads.find((t) => t.id === chat.sideOf && !t.archivedAt) : undefined;
  return over ? pageOf(state, over) : chat;
}

/** The chats over `chat`, each the one the next reports to, its session's own first: its title bar's crumbs, after its project's. */
export function chainOf(state: AppState, chat: ThreadInfo): ThreadInfo[] {
  const byId = lookup(state.threads);
  const chain: ThreadInfo[] = [];
  const seen = new Set([chat.id]);
  for (let up = byId(chat.parentId ?? ""); up && !seen.has(up.id) && !up.archivedAt; up = byId(up.parentId ?? "")) {
    seen.add(up.id);
    chain.unshift(up);
  }
  return chain;
}

/** The bar a chat was picked on (View's `page`), while it's still one of that bar's tabs: its own chat, or an agent directly under it. */
function barOf(state: AppState, view: View, chat: ThreadInfo): ThreadInfo | undefined {
  const bar = view.kind === "thread" && view.page !== undefined ? state.threads.find((t) => t.id === view.page && !t.archivedAt) : undefined;
  return bar && (bar.id === chat.id || (chat.parentId === bar.id && isAgent(chat))) ? bar : undefined;
}

/**
 * A tab bar's tabs after its own chat's (`page`), in their order (byTabOrder): the agents directly under it (shared/sessions.ts),
 * wherever each works, open ones, each named by its chat's title (the user's call, Dec 22: "they all get the name of their
 * session"). One alone on a branch the app made for it (a worktree of the app's, not the bar's own chat's, no other open chat
 * there) is keyed by that branch, which its × takes too.
 */
function agentsOf(threads: ThreadInfo[], project: Project | undefined, page: ThreadInfo): AgentChat[] {
  const open = threads.filter((t) => !t.archivedAt);
  const branchOf = (chat: ThreadInfo) => {
    const worktree = project?.worktrees.find((w) => w.path === chat.worktreePath);
    const alone = worktree && worktree.own && !worktree.isMain && worktree.path !== page.worktreePath && chatsIn(open, worktree.path).every((t) => t.id === chat.id);
    return alone ? worktree : null;
  };
  return agentsUnder(open, page.id).map((chat) => ({ key: branchOf(chat)?.path ?? chat.id, chat }));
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

/** In a repository, where a page's session's own chat works (another coding agent's chat's, or a box's, where it is). */
function taskOf(project: Project | undefined, root: ThreadInfo | undefined, at: Target | null): Task | null {
  const where = root ? root.worktreePath : at?.worktreePath;
  return project?.git && where ? { projectId: project.id, worktreePath: where } : null;
}

/** A task's PR reviewers' reviews of its commits, newest first (its column's Background tab lists them). */
function reviewsOf(state: AppState, task: Task | null) {
  return { reviewRuns: task ? state.reviewRuns.filter((r) => r.task === task.worktreePath).reverse() : [] };
}

/** A page's row on its board: its session's, on any of its tabs, or its bot's; none for a board, or another coding agent's chat. */
function rowOf(view: View, taskRoot: ThreadInfo | undefined): string | null {
  if (view.kind === "remote") return view.taskId;
  return view.kind === "bot" ? view.botId : (taskRoot?.id ?? null);
}

/**
 * What a page shows, and where: its chat, its place and its session's (docs/design.md, A task), its tab bar's own chat (`page`:
 * pageOf) and the tabs after it (null outside a session's chats); its board and box (and the project its Just me is for), its
 * crumb's project and its row there.
 */
function locate(state: AppState, view: View) {
  const at = placeOf(state, view);
  const project = state.projects.find((p) => p.id === at?.projectId);
  const thread = view.kind === "thread" ? state.threads.find((t) => t.id === view.threadId) : undefined;
  const taskRoot = thread && taskRootOf(state, thread);
  const page = thread && (barOf(state, view, thread) ?? pageOf(state, thread));
  const task = taskOf(project, taskRoot, at);
  const board = boardOf(view, project);
  // Where the page is, for the sidebar: its board, or the project of the task (or chat) it shows.
  const here: Scope | null = board ?? (project ? { kind: "project", project } : null);
  const box = boxOf(state, view);
  return {
    thread, at, task, taskRoot, page, board, here, box, justMeFor: board?.kind === "project" ? board.project.id : board?.kind ?? null, back: view.kind === "new" ? null : project,
    row: rowOf(view, taskRoot),
    agentChats: page ? agentsOf(state.threads, project, page) : null,
    over: page ? chainOf(state, page) : [],
    ...reviewsOf(state, task),
    // A PR review's page is in its project, at no place with chats: ⌃Tab goes from it to its board's box, not into a chat there.
    atPlace: view.kind === "new" ? isPlace(view.target, state.projects) : view.kind !== "bot",
    cwd: folderOf(at, thread, project),
  };
}

/**
 * The column's folder (its changes', files', CI's and terminal's): the chat shown's (a new worktree's repository's checkout);
 * none without a folder, or while a chat's own worktree (an agent's branch) is being made.
 */
function folderOf(at: Target | null, thread: ThreadInfo | undefined, project: Project | undefined): string | null {
  if (thread?.making && (thread.worktreePath === null || isAgent(thread))) return null;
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The section Settings shows; or a link followed, till it's shown (then its section).
  const [settingsSection, setSettingsSection] = useState<SettingsSection | SettingsLink>("account");
  // Invite people…'s dialog, open.
  const [inviting, setInviting] = useState(false);
  // ⌘K's search of the chats, open (ChatSearch).
  const [searching, setSearching] = useState(false);
  const [requestToShow, setRequestToShow] = useState<{ id: string }>();
  const [projectSettingsFor, setProjectSettingsFor] = useState<string | null>(null);
  // The project a new bot's onboarding is open for (BotOnboard's NewBotOnboard).
  const [newBotFor, setNewBotFor] = useState<string | null>(null);
  // The project a new PR review's onboarding is open for (ReviewOnboard's NewReviewOnboard).
  const [newReviewFor, setNewReviewFor] = useState<string | null>(null);
  // The bot whose settings are open (BotSettings).
  const [botSettingsFor, setBotSettingsFor] = useState<string | null>(null);
  // Don't reopen a removed project's settings if that project becomes available later.
  if (projectSettingsFor && !state.projects.some((p) => p.id === projectSettingsFor)) setProjectSettingsFor(null);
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
  const view = useShownView(shownNow.nav.view, state, listedProjects);
  // Track the last drawn view and state for sessions being made, pages opened and side columns changed later.
  const viewNow = useRef(view);
  const stateNow = useRef(state);
  useLayoutEffect(() => {
    viewNow.current = view;
    stateNow.current = state;
  });
  const pageHistory = usePageHistory(state, view, shownNow);
  const located = useMemo(() => locate(state, view), [state, view]);
  const remote = useRemoteNavigation(state, located.board, view, pageHistory.setView);
  const { agentThread, shownKey, shownTab, sideKey } = shownOf(view, located, useAgentThreads(located.at?.projectId ?? null));
  // Each chat's column starts hidden, with no tabs, till it's opened (docs/design.md, The side column).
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
  const dialogs = { settingsOpen, setSettingsOpen, settingsSection, setSettingsSection, inviting, setInviting, searching, setSearching, projectSettingsFor, setProjectSettingsFor, newBotFor, setNewBotFor, newReviewFor, setNewReviewFor, botSettingsFor, setBotSettingsFor };
  const shown = { view, viewNow, ...pageHistory, ...located, agentThread, shownKey, shownBefore, makingProjects, setMakingProjects, naming, setNaming, boxPlaces, setBoxPlaces };
  return { state, listedProjects, ...dialogs, ...shown, ...remote, requestToShow, setRequestToShow, sides, setSides, sideKey, sideChats, sideSize: side.size, stateNow, panes, sideShown: side.open && panes.side.length > 0 };
}

type ShellState = ReturnType<typeof useShellState>;

function sideColumn(s: ShellState) {
  /**
   * A column changed (the shown tab's, unless `key`): its tabs (`change`, given them as they show, its side chats among them),
   * and shown or hidden (`open`); as it was, it's the same.
   */
  const updatePanes = (change: (panes: Panes) => Panes, key = s.sideKey, open?: boolean) =>
    s.setSides((all) => {
      const was = all[key] ?? closedSide;
      const next = withPanes(was, change(withChats(was.panes, sideChatsOf(s.stateNow.current.threads, key))), open);
      return next.open === was.open && next.panes === was.panes ? all : { ...all, [key]: next };
    });
  /** A column as the user changes it, not an agent: in the one shown, they're in the half they change from then on (userAt.ts). */
  const byUser = (change: (panes: Panes) => Panes, key = s.sideKey) => (key === s.sideKey ? (panes: Panes) => userWent(panes, change(panes)) : change);
  const openBeside = (change: (panes: Panes) => Panes, key = s.sideKey) => updatePanes(byUser(change, key), key, true);
  /**
   * What a link clicked opens beside a chat, in front (docs/design.md, Link). Its tab there already is lit, as what a link into
   * Settings goes to is (Lit), so the click shows where it went even if that was in front; one it's just made isn't.
   */
  const openLinked = (change: (panes: Panes) => Panes, key = s.sideKey) => {
    const was = (s.sides[key] ?? closedSide).panes;
    const next = change(was);
    const tab = (next.at === "low" ? next.low : next)?.shown;
    openBeside(change, key);
    if (tab && tabsOf(was).some((t) => t.key === tab)) whenDrawn(`.side-tab[data-key="${CSS.escape(tab)}"]`, lightTab);
  };
  const hideSide = () => {
    userInChat();
    updatePanes((p) => p, s.sideKey, false);
  };
  const toggleSide = () => (s.sideShown ? hideSide() : openBeside((p) => withFirstTab(s.cwd === null ? withoutFolder(p) : p)));
  const closeSideTab = (key: string) => {
    const tab = tabsOf(s.panes).find((t) => t.key === key);
    if (tab?.kind === "browser") void api.browserClose(tab.id);
    // A side chat's closed as a chat is: Settings › Archived sidebar items has it.
    if (tab?.kind === "chat") editThread(tab.id, () => api.archiveThread(tab.id, true), (t) => ({ ...t, archivedAt: Date.now() }));
    updatePanes(byUser((p) => closeSide(p, key)));
  };
  /** The shown column's width, dragged: its tab's own from then on (a percent of the chat's row). */
  const sizeSide = (size: number) =>
    s.setSides((all) => {
      const was = all[s.sideKey] ?? closedSide;
      return was.size === size ? all : { ...all, [s.sideKey]: { ...was, size } };
    });
  return { updatePanes, byUser, openBeside, openLinked, hideSide, toggleSide, closeSideTab, sizeSide };
}

function pages(s: ShellState, { updatePanes, openBeside }: ReturnType<typeof sideColumn>) {
  const markBox = (target: Target, on: boolean) =>
    s.setBoxPlaces((all) => {
      const key = draftKey(target);
      if (all.has(key) === on) return all;
      return on ? new Set([...all, key]) : new Set([...all].filter((k) => k !== key));
    });
  const startNew = (target: Target, show: (view: View) => void = s.setView) => {
    updatePanes(() => noPanes, NEW_TAB);
    markBox(target, true);
    show(boxAt(target));
  };
  /**
   * A chat shown, on its own tab bar, or as a tab of the one over it (`bar`); a side chat, its chat, its column open on it
   * (docs/design.md, A side chat); and what else it changes (`alongside`).
   */
  const openThread = (threadId: string, alongside?: () => void, bar?: string) => {
    userInChat();
    alongside?.();
    const beside = s.state.threads.find((t) => t.id === threadId)?.sideOf;
    if (beside) openBeside((p) => openChat(p, threadId), beside);
    s.setView({ kind: "thread", threadId: beside ?? threadId, ...(bar !== undefined && { page: bar }) });
  };
  /** One of the tab bar shown's tabs shown (picked, ⌃Tab'd to, made, or in a closed one's place), on that bar (View's `page`). */
  const openTab = (threadId: string) => {
    userInChat();
    s.setView({ kind: "thread", threadId, ...(s.page && { page: s.page.id }) });
  };
  const showBoard = (target: Target, show: (view: View) => void = s.setView) => (s.boxPlaces.has(draftKey(target)) ? show(boxAt(target)) : startNew(target, show));
  /** A project's board (none: All projects), its box making a Session, focused, folded or out as it was (the user's call, Dec 17). */
  const newTaskIn = (projectId: string | undefined) => {
    askBox("run", projectId);
    // Keep the current board's worktree and attachments when focusing its own composer.
    if (s.board?.kind === "project" && s.board.project.id === projectId) return;
    if (projectId) showBoard(boardTarget(s.state.projects, projectId));
    else s.setView({ kind: "all" });
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.kanban ${WORDS}`)?.focus());
  };
  /** + New and ⌘N focus the session composer on the current board or the first available project. */
  const newTask = () => newTaskIn(s.at?.projectId ?? s.listedProjects.at(0)?.id);
  /**
   * Back and Forward (docs/design.md, Back and forward): to the page shown before this one, or the one gone back from, as it was
   * left. A teammate's session shows once it's read; a board, where it was scrolled, the row of the page left lit if it's on it.
   */
  const step = (way: Way) => {
    const page = s.pageTo(way);
    if (!page) return;
    const show = (as: View) => s.stepTo(way, page, as);
    userInChat();
    if (page.kind === "remote") return s.openRemote(page.taskId, page.chatId, () => show(page));
    if (page.kind !== "new" && page.kind !== "all") return show(page);
    const onIt = page.kind === "all" || page.target.projectId === s.back?.id;
    returnToBoard(onIt ? s.row : null, () => (page.kind === "all" ? show(page) : showBoard(boardTarget(s.state.projects, page.target.projectId), show)));
  };
  /** A title bar's crumb: its project's board, or All projects', the page's row lit on it. */
  const openCrumb = (crumb: Scope["kind"]) => {
    if (!s.back) return;
    const target = boardTarget(s.state.projects, s.back.id);
    returnToBoard(s.row, () => (crumb === "all" && s.allBoard ? s.setView(s.allBoard) : showBoard(target)));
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
    markBox, startNew, openThread, openTab, openCrumb, newTask, newTaskIn, goBack: () => step("past"), goForward: () => step("next"),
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
      if (!s.page || !s.agentChats) return;
      const chats = [s.page, ...s.agentChats.map((a) => a.chat)];
      const next = chats.at((Math.max(0, chats.findIndex((c) => c.id === s.shownKey)) + step) % chats.length);
      if (next && next.id !== s.shownKey) openTab(next.id);
    },
    addAgent: () => addAgent(s, openTab),
  };
}

/**
 * A tab bar's +: an agent under the bar's own chat (`page`, a session's own or an agent alike), its tab and chat at once, as
 * they'll be saved (making.ts), where that chat works till its own branch is made. If it can't be made, that chat again.
 */
function addAgent(s: ShellState, openThread: (threadId: string) => void) {
  const manager = s.page;
  if (!manager) return;
  const ai = queryClient.getQueryData<AiSettings>(aiSettingsKey);
  const agent = agentBeingMade(s.state, manager, crypto.randomUUID(), { origin: queryClient.getQueryData(chatOriginQuery.queryKey), ai });
  const done = startMaking(agent);
  openThread(agent.id);
  api.createAgent(manager.id, agent.id).then(
    ({ state: next }) => {
      putState(next);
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
