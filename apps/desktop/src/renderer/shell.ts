import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { isAgent, lookup, sessionIdOf, subtreeOf } from "../shared/sessions";
import { isSideChat, type AgentThread, type AiSettings, type AppState, type NewProjectKind, type Project, type RepoReviewer, type ThreadInfo } from "../shared/types";
import { api } from "./api";
import { agentKey, NEW_TAB } from "./ChatTabs";
import { useChoose, useConfirm } from "./ConfirmDialog";
import { useConnectGitHub } from "./ConnectGitHub";
import type { Scope } from "./Kanban";
import { draftKey } from "./composerDrafts";
import { agentBeingMade, startMaking } from "./making";
import { WORDS } from "./MessageField";
import { lightSide, returnToBoard } from "./moved";
import { askBox } from "./NewChat";
import { sidebarProjects } from "./openProjects";
import { usePageHistory, type Way } from "./pageHistory";
import { useRemoteNavigation } from "./remoteReads";
import { aiSettingsKey, chatOriginQuery, editThread, putState, queryClient, statusQuery, useAgentThreads, useAiSettings } from "./queries";
import { waitsOnYou } from "../shared/sessionState";
import { readSettings, whenSettingsRead, type SettingsSection } from "./SettingsModal";
import { followLinksWith, type SettingsLink } from "./settingsLinks";
import { useReadFirst } from "./readFirst";
import { closedSide, closeSide, noPanes, openChat, sideChatsOf, tabsOf, wentBackTo, withChats, withFirstTab, withoutBoard, withoutFolder, withPanes, type Panes } from "./sideTabs";
import { boardTarget, chatsIn, isPlace, projectTarget, type Target } from "./target";
import { report } from "./ui/ErrorPopups";
import { steppedOff } from "./backKeys";
import { focusSide } from "./sideFocus";
import { stayInColumn, userInChat, userWent } from "./userAt";

/** The board's task destination. What's typed and attached in its box is its draft, by that place (composerDrafts.ts). */
export interface Box {
  target: Target;
}

/**
 * What the page shows. A chat being made shows at once as it'll be (making.ts); a project being made, a page of its own at
 * once, quiet until the project takes its place.
 */
export type View =
  // A board: a project's page, on one of its tabs (none: its first); All projects' has none.
  | ({ kind: "new"; tab?: ProjectTab } & Box)
  // A chat, on its session's tab bar (pageOf).
  | { kind: "thread"; threadId: string }
  | { kind: "agent"; projectId: string; thread: AgentThread }
  | { kind: "remote"; taskId: string; chatId: string | null }
  // A bot's page (docs/design.md, A PR bot), on one of its tabs.
  | { kind: "bot"; projectId: string; botId: string; tab: BotTab; /** Its Runs on this review of its, its group open: Jump to PR bot's. */ reveal?: string }
  | { kind: "making-project"; key: string }
  // All projects defaults to the last project written to. Picking a worktree or attaching a file fixes its target.
  | { kind: "all"; pick?: Target };

export const boxAt = (target: Target, tab?: ProjectTab): View => ({ kind: "new", target, ...(tab && { tab }) });

/**
 * A project's page's tabs (docs/design.md, A project's page; Mathew's call, Dec 31: "2 tabs on project page, the sessions and just
 * the default thing like andrew added with my modifications of centered inputbox and title"): its box over the page's middle,
 * which a project opens on; its board, its sessions.
 */
export type ProjectTab = "home" | "sessions";

/** The tab a project's page opens on: New session; the checks' (--mock-ai, VOID_PROJECT_TAB) Sessions, those that look at its board (main.ts). */
export const FIRST_TAB: ProjectTab = window.bridge.projectTab ?? "home";

/** A bot's page's tabs: the tasks it reviewed; what it checks, as typed. */
export type BotTab = "runs" | "instructions" | "learnings";

/**
 * A bot's page (docs/design.md, A PR bot), on `tab`: opened (its row on its board), its Instructions, whichever tab it was left
 * on (the user's call, Dec 31: "when you click on a PR bot it should take you to instructions as the first thing, not to this
 * runs tab"); each tab as it was left (kept drawn). Back and Forward show it as it was shown (pageHistory.ts keeps its view);
 * Review PR and Jump to PR bot, its Runs.
 */
export function botPage(bot: RepoReviewer, tab: BotTab = "instructions", reveal?: string): View {
  return { kind: "bot", projectId: bot.projectId, botId: bot.id, tab, ...(reveal && { reveal }) };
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
 * The chat whose tab bar `chat`'s shown on: its session's own, the top of the open chats over it, its tab first and every agent
 * under it after it, at any depth, whichever of them is shown, so nothing on the bar moves as another's picked (docs/design.md, A
 * task; the user's call, Dec 31: "it should show everything down from root agent in tabs"; each chat's own bar of those directly
 * under it from Dec 24). A side chat's, its chat's; one archived, opened to read, its own (it's no tab of theirs).
 */
export function pageOf(state: AppState, chat: ThreadInfo): ThreadInfo {
  const over = chat.role === "side" ? state.threads.find((t) => t.id === chat.sideOf && !t.archivedAt) : undefined;
  if (over) return pageOf(state, over);
  return chat.archivedAt ? chat : (chainOf(state, chat)[0] ?? chat);
}

/** The chats over `chat`, each the one the next reports to, its session's own first: where it is (chatCrumbs.ts), its tab bar's the first (pageOf). */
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

/**
 * A tab bar's tabs after its own chat's (`page`): every agent under it, at any depth, each after the one it reports to, those under
 * one in their order (byTabOrder), as the sidebar lists them (shared/sessions.ts subtreeOf), wherever each works, open ones, each
 * named by its chat's title (the user's call, Dec 22: "they all get the name of their session"). One alone on a branch the app
 * made for it (a worktree of the app's, not the bar's own chat's, no other open chat there) is keyed by that branch, which its ×
 * takes too.
 */
function agentsOf(threads: ThreadInfo[], project: Project | undefined, page: ThreadInfo): AgentChat[] {
  const open = threads.filter((t) => !t.archivedAt);
  const branchOf = (chat: ThreadInfo) => {
    const worktree = project?.worktrees.find((w) => w.path === chat.worktreePath);
    const alone = worktree && worktree.own && !worktree.isMain && worktree.path !== page.worktreePath && chatsIn(open, worktree.path).every((t) => t.id === chat.id);
    return alone ? worktree : null;
  };
  return subtreeOf(open, page.id).map((chat) => ({ key: branchOf(chat)?.path ?? chat.id, chat }));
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
 * pageOf, its session's) and the tabs after it (null outside a session's chats); its board and box (and the project its Just me is
 * for), its crumb's project and its row there.
 */
function locate(state: AppState, view: View) {
  const at = placeOf(state, view);
  const project = state.projects.find((p) => p.id === at?.projectId);
  const thread = view.kind === "thread" ? state.threads.find((t) => t.id === view.threadId) : undefined;
  const taskRoot = thread && taskRootOf(state, thread);
  const page = thread && pageOf(state, thread);
  const task = taskOf(project, taskRoot, at);
  const board = boardOf(view, project);
  // Where the page is, for the sidebar: its board, or the project of the task (or chat) it shows.
  const here: Scope | null = board ?? (project ? { kind: "project", project } : null);
  const box = boxOf(state, view);
  return {
    thread, at, task, taskRoot, page, board, here, box, justMeFor: board?.kind === "project" ? board.project.id : board?.kind ?? null, back: view.kind === "new" ? null : project,
    row: rowOf(view, taskRoot),
    agentChats: page ? agentsOf(state.threads, project, page) : null,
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
  // The project a new PR bot's onboarding is open for (ReviewOnboard's NewReviewOnboard).
  const [newReviewFor, setNewReviewFor] = useState<string | null>(null);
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
  const sideShown = side.open && panes.side.length > 0;
  const sideFull = sideShown && side.full === true;
  // Behind its column, full screen, the chat's out of sight: put away as any kept one is, and not seen (what it says is new).
  const chatInSight = sideFull ? undefined : located.thread;
  /** Settings, or a project's, over the page: no chat's looked at. */
  const covered = settingsOpen || projectSettingsFor !== null;
  const dialogs = { settingsOpen, setSettingsOpen, settingsSection, setSettingsSection, inviting, setInviting, searching, setSearching, projectSettingsFor, setProjectSettingsFor, newReviewFor, setNewReviewFor };
  const shown = { view, viewNow, ...pageHistory, ...located, agentThread, shownKey, shownBefore, makingProjects, setMakingProjects, naming, setNaming, boxPlaces, setBoxPlaces };
  return { state, listedProjects, ...dialogs, ...shown, ...remote, requestToShow, setRequestToShow, sides, setSides, sideKey, sideChats, sideSize: side.size, stateNow, panes, sideShown, sideFull, chatInSight, covered };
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
  const byUser = (change: (panes: Panes) => Panes, key = s.sideKey) => {
    if (key !== s.sideKey) return change;
    return (panes: Panes) => {
      const next = userWent(panes, change(panes));
      if (next !== panes) focusSide();
      return next;
    };
  };
  /**
   * The user sent to a tab by anything but the tab itself (docs/design.md, Lit): one there already is lit, so the click shows
   * where it went even if that was in front; one it's just made isn't.
   */
  const goToTab = (change: (panes: Panes) => Panes, key = s.sideKey, open?: boolean) => {
    const went: { to: string | null } = { to: null };
    const going = (was: Panes) => {
      const next = change(was);
      went.to = wentBackTo(was, next);
      return next;
    };
    updatePanes(byUser(going, key), key, open);
    if (went.to !== null) lightSide(key, went.to);
  };
  /** What the user opens beside a chat, from anywhere: its tab in front (goToTab), the column shown. */
  const openBeside = (change: (panes: Panes) => Panes, key = s.sideKey) => goToTab(change, key, true);
  /** The column shown with no tab lit: by a key or button that shows and hides it, or with a page gone to, which shows where the user went. */
  const showBeside = (change: (panes: Panes) => Panes, key = s.sideKey) => updatePanes(byUser(change, key), key, true);
  const hideSide = () => {
    userInChat();
    updatePanes((p) => p, s.sideKey, false);
  };
  const toggleSide = () => (s.sideShown ? hideSide() : showBeside((p) => withFirstTab(s.cwd === null ? withoutFolder(p) : p)));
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
  /** A column made full screen, its chat put away as it is; or beside its chat again. */
  const fillSide = (full: boolean, key = s.sideKey) =>
    s.setSides((all) => {
      const was = all[key];
      if (!full) stayInColumn();
      return !was || (was.full === true) === full ? all : { ...all, [key]: { ...was, full } };
    });
  return { updatePanes, byUser, goToTab, openBeside, showBeside, hideSide, toggleSide, closeSideTab, sizeSide, fillSide };
}

function pages(s: ShellState, { updatePanes, openBeside, showBeside, fillSide }: ReturnType<typeof sideColumn>) {
  const markBox = (target: Target, on: boolean) =>
    s.setBoxPlaces((all) => {
      const key = draftKey(target);
      if (all.has(key) === on) return all;
      return on ? new Set([...all, key]) : new Set([...all].filter((k) => k !== key));
    });
  /** A project's page (none: All projects), on its first tab unless another's asked for (`tab`: View on board's, Back's). */
  const startNew = (target: Target, show: (view: View) => void = s.setView, tab?: ProjectTab) => {
    updatePanes(() => noPanes, NEW_TAB);
    markBox(target, true);
    show(boxAt(target, tab));
  };
  /**
   * A chat shown, on its session's tab bar; a side chat, its chat, its column open on it (docs/design.md, A side chat); and what
   * else it changes (`alongside`). Another chat's column is as it was left, full screen too, unless the chat behind it has
   * something for you; the chat shown, asked for again, is back from behind its own.
   */
  const openThread = (threadId: string, alongside?: () => void) => {
    userInChat();
    steppedOff();
    alongside?.();
    const beside = s.stateNow.current.threads.find((t) => t.id === threadId)?.sideOf;
    // Its chat's page shown already, only its tab says where the user went: lit, as any gone back to.
    if (beside) (s.shownKey === beside ? openBeside : showBeside)((p) => openChat(p, threadId), beside);
    else if (threadId === s.shownKey || waitsOnYou(s.stateNow.current, threadId)) fillSide(false, threadId);
    s.setView({ kind: "thread", threadId: beside ?? threadId });
  };
  /** One of the tab bar shown's tabs shown (picked, ⌃Tab'd to, made, or in a closed one's place). */
  const openTab = (threadId: string) => {
    userInChat();
    s.setView({ kind: "thread", threadId });
  };
  const showBoard = (target: Target, show: (view: View) => void = s.setView, tab?: ProjectTab) => (s.boxPlaces.has(draftKey(target)) ? show(boxAt(target, tab)) : startNew(target, show, tab));
  /**
   * A project's board (none: All projects), its box making a Session, focused, folded or out as it was (the user's call, Dec 17):
   * a project's page on its New session tab, where that box is in its middle.
   */
  const newTaskIn = (projectId: string | undefined) => {
    askBox(projectId);
    // Keep the current board's worktree and attachments when focusing its own composer.
    const view = s.viewNow.current;
    if (s.board?.kind === "project" && s.board.project.id === projectId) return view.kind === "new" && (view.tab ?? FIRST_TAB) !== FIRST_TAB && s.setView({ ...view, tab: FIRST_TAB });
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
    // A project's page on the tab it was left on; the row of the page left lit where it's drawn (All projects', Sessions).
    const onIt = page.kind === "all" || (page.target.projectId === s.back?.id && (page.tab ?? FIRST_TAB) === "sessions");
    returnToBoard(onIt ? s.row : null, () => (page.kind === "all" ? show(page) : showBoard(boardTarget(s.state.projects, page.target.projectId), show, page.tab)));
  };
  /** A title bar's crumb: its project's board, on its Sessions tab, or All projects', the page's row lit on it. */
  const openCrumb = (crumb: Scope["kind"]) => {
    if (!s.back) return;
    const target = boardTarget(s.state.projects, s.back.id);
    returnToBoard(s.row, () => (crumb === "all" && s.allBoard ? s.setView(s.allBoard) : showBoard(target, s.setView, "sessions")));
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
     * (never out of the task). A chat with no tab of its own (a branch's later one) is where its task's own tab is. On a
     * project's page, its other tab (it has two).
     */
    openNeighbor: (step: 1 | -1) => {
      const view = s.viewNow.current;
      if (view.kind === "new" && s.board?.kind === "project") return s.setView({ ...view, tab: (view.tab ?? FIRST_TAB) === "sessions" ? "home" : "sessions" });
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
