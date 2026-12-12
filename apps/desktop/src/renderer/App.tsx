import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FileUIPart } from "ai";
import clsx from "clsx";
import { ArrowLeft, ChevronRight, LoaderCircle, PanelRight } from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import type { AgentThread, AppCommand, AppState, BrowserState, ChatMode, NewProjectKind, Project, RequestAnswer, SkillId, Thread, UserRequest, Worktree } from "../shared/types";
import { api, on, platform } from "./api";
import { attachmentKey, OpenAttachment } from "./attachmentFiles";
import { textDataUrl } from "./attachments";
import { agentKey, agentTabValue, MainTabs, NEW_TAB, placeTabs, type AgentTab } from "./ChatTabs";
import { useConfirm, useConfirming } from "./ConfirmDialog";
import { closeFileTab } from "./fileDrafts";
import { useIncognito } from "./incognito";
import { Kanban, type Scope } from "./Kanban";
import { ChatPlace, KEPT_CHATS, KeptChats, useChatBoxes } from "./KeptChats";
import { firstLine, NewChat, type NewTask } from "./NewChat";
import { draftKey, draftOf, setDraft } from "./newChatDrafts";
import { PopupBoundary } from "./popups";
import { PrSuggestion } from "./prAction";
import { accountQuery, aiSettingsKey, openWhenRead, refreshWorktree, stateKey, statusQuery, useAddProject, useAgentThreads, useAiSettings, useAppState, useSetChatMode, useStableCallbacks, useUpdateState } from "./queries";
import { RemoteTaskPage } from "./RemoteTask";
import type { MenuEntry } from "./RightClickMenu";
import { SettingsModal, type SettingsSection } from "./SettingsModal";
import { ProjectSettingsModal } from "./settings/ProjectSettings";
import { chooseBrowser, closeFile, closeSide, isLoneNewTab, noPanes, openBrowser, openFile, openSide, withFirstTab, withoutFolder, type Panes } from "./sideTabs";
import { Sidebar } from "./Sidebar";
import { SignIn } from "./SignIn";
import { isPlace, noProject, projectTarget, type Target } from "./target";
import { Tip } from "./Tip";
import { EmptyState } from "./ui/EmptyState";
import { showError } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";
import "./panels.css";

// Loaded once the window's first idle, so they draw at once from then on (`lazy` alone waits on the import even once it's
// loaded, its fallback up for 300ms).
const ThreadView = lazyWithPreload(() => import("./ThreadView").then((m) => ({ default: m.ThreadView })));
const AgentThreadView = lazyWithPreload(() => import("./AgentThreadView").then((m) => ({ default: m.AgentThreadView })));
const SidePanel = lazyWithPreload(() => import("./Panes").then((m) => ({ default: m.SidePanel })));
requestIdleCallback(() => {
  void ThreadView.preload();
  void AgentThreadView.preload();
  void SidePanel.preload();
});

declare global {
  interface WindowEventMap {
    /** A link clicked in an agent's visual (Widget): beside the chat, or (`outside`) in the system's browser. */
    "void:open-link": CustomEvent<{ url: string; outside: boolean }>;
    /** A chat a reply links (Markdown's ChatLink). */
    "void:open-chat": CustomEvent<string>;
  }
}

/** A board's box: where it makes a task (a project's, or a chat in the worktree picked in it), its files, a message it sends as it opens. */
interface Box {
  target: Target;
  send: { id: number; text: string; worktreeName: string } | null;
  files: FileUIPart[];
}

/** Every project's board's box's project at first: the one a message was last sent in (a task's, or one sent to it); none, none. */
function lastProject({ threads, projects }: AppState): Target {
  let last = { at: 0, projectId: null as string | null };
  for (const thread of threads) {
    const sent = thread.messages.reduce((at, m) => (m.role === "user" && m.createdAt > at ? m.createdAt : at), 0);
    if (sent > last.at && (thread.projectId === null || projects.some((p) => p.id === thread.projectId))) last = { at: sent, projectId: thread.projectId };
  }
  return { projectId: last.projectId, worktreePath: null };
}

/** What the page shows. Being made (a chat, a project), a page shows at once, quiet until what's made takes its place. */
type View =
  | ({ kind: "new" } & Box)
  | { kind: "thread"; threadId: string }
  | { kind: "agent"; projectId: string; thread: AgentThread }
  | { kind: "remote"; taskId: string }
  | { kind: "starting"; title: string; target: Target; spec: boolean }
  | { kind: "making-project"; key: string }
  // `pick`, the project its box's picker has (or no project); till one's picked, the one last written to (lastProject).
  | { kind: "all"; pick?: Target };

type Made = Pick<NewTask, "visibility">;

interface Side {
  open: boolean;
  panes: Panes;
}
const closedSide: Side = { open: false, panes: noPanes };
/** Each column without the tab of browser tab `id`, which its agent closed. */
function withoutBrowser(sides: Readonly<Record<string, Side>>, id: string): Readonly<Record<string, Side>> {
  const key = `browser:${id}`;
  const has = (side: Side) => side.panes.side.some((t) => t.key === key);
  if (!Object.values(sides).some(has)) return sides;
  return Object.fromEntries(Object.entries(sides).map(([k, side]) => [k, has(side) ? { ...side, panes: closeSide(side.panes, key) } : side]));
}
const noRequests: UserRequest[] = [];
const PR_URL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/;

/** An optional prop, left out while it has no value. */
function some<K extends string, V>(key: K, value: V | null | undefined): Partial<Record<K, V>> {
  const prop: Partial<Record<K, V>> = {};
  if (value !== null && value !== undefined) prop[key] = value;
  return prop;
}

const withoutKey = <T extends object, K extends keyof T>(item: T, key: K): Omit<T, K> => {
  const { [key]: _, ...rest } = item;
  return rest;
};

/** A page's address as browsers tell pages apart: the same page written two ways is one (a bare host gets its /). */
const address = (url: string) => URL.parse(url)?.href ?? url;

function report(err: unknown) {
  console.error(err);
  if (!(err instanceof Error && err.name === "AbortError")) showError("That didn’t work", err);
}

const chatsIn = (threads: Thread[], path: string) => threads.filter((t) => t.worktreePath === path && !t.archivedAt).sort((a, b) => a.createdAt - b.createdAt);

/** The task a place is in: for a task's branch, its task. */
function taskPlace(projects: Project[], place: Target): Target {
  const task = projects.find((p) => p.id === place.projectId)?.worktrees.find((w) => w.path === place.worktreePath)?.task;
  return { projectId: place.projectId, worktreePath: task ?? place.worktreePath };
}

/** A chat's task's own chat, whose column beside it is the task's: in a repository, its swarm manager (its first with no role). */
function taskRootOf(state: AppState, chat: Thread): Thread {
  const { worktreePath } = taskPlace(state.projects, chat);
  const git = state.projects.find((p) => p.id === chat.projectId)?.git;
  return (git && worktreePath && chatsIn(state.threads, worktreePath).find((t) => !t.role)) || chat;
}

function placeOf(state: AppState, view: View): Target | null {
  switch (view.kind) {
    case "new":
    case "starting":
      return view.target;
    case "thread":
      return state.threads.find((t) => t.id === view.threadId) ?? null;
    case "agent":
      return { projectId: view.projectId, worktreePath: view.thread.worktreePath };
    case "remote": {
      const projectId = state.remoteTasks.find((t) => t.id === view.taskId)?.projectId;
      return projectId ? projectTarget(projectId) : null;
    }
    case "making-project":
    case "all":
      return null;
  }
}

/** What a page shows, and where: its chat, its place and its task (docs/design.md, A task), the task's agents, oldest first; its board. */
function locate(state: AppState, view: View) {
  const thread = view.kind === "thread" ? state.threads.find((t) => t.id === view.threadId) : undefined;
  const at = placeOf(state, view);
  const project = state.projects.find((p) => p.id === at?.projectId);
  const { worktreePath: taskPath } = at ? taskPlace(state.projects, at) : { worktreePath: null };
  const task = project && taskPath ? { projectId: project.id, worktreePath: taskPath } : null;
  const branches = (task && project?.worktrees.filter((w) => w.task === task.worktreePath)) || [];
  const taskRoot = thread ? taskRootOf(state, thread) : null;
  const inTask = !!taskRoot && !!project?.git && !!task;
  const threads = inTask ? state.threads : [];
  const agentChats = [
    ...(task ? chatsIn(threads, task.worktreePath) : [])
      .filter((t) => t.id !== taskRoot?.id)
      .map((chat): { key: string; branch: Worktree | null; chat: Thread } => ({ key: chat.id, branch: null, chat })),
    ...branches.flatMap((branch) => chatsIn(threads, branch.path).slice(0, 1).map((chat) => ({ key: branch.path, branch, chat }))),
  ].sort((a, b) => a.chat.createdAt - b.chat.createdAt);
  // A box's board: its project's (with a worktree picked in the box, that's the box's), or No project's.
  const board: Scope | null = view.kind === "all" ? { kind: "all" } : view.kind !== "new" ? null : project ? { kind: "project", project } : { kind: "none" };
  return {
    thread,
    remote: view.kind === "remote" ? state.remoteTasks.find((t) => t.id === view.taskId) : undefined,
    at,
    place: at && { projectId: at.projectId, worktreePath: at.worktreePath },
    task,
    project,
    branches,
    atPlace: view.kind !== "new" || isPlace(view.target, state.projects),
    board,
    taskRoot,
    inTask,
    agentChats,
    // The terminal's folder: what's shown's (a new worktree's repository's checkout); none without a folder.
    cwd: at?.worktreePath ?? project?.path ?? null,
  };
}

// Typing with nothing to type into focused (the page, or a button, like a sidebar row's) types into the chat's input box.
function typeIntoChat(event: KeyboardEvent) {
  if ([event.defaultPrevented, event.isComposing, event.metaKey, event.ctrlKey, event.altKey, event.key.length !== 1].some(Boolean)) return;
  const focused = document.activeElement;
  const onButton = focused instanceof HTMLButtonElement || focused instanceof HTMLAnchorElement;
  if (focused && focused !== document.body && !onButton) return;
  // A button takes Space as a click; menus, dialogs and lists take keys of their own.
  if (onButton && (event.key === " " || focused.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tree"]'))) return;
  const box = document.querySelector<HTMLTextAreaElement>(".conversation .composer textarea, .kanban .composer textarea");
  // Focused as the key goes down, the box gets the character.
  if (box && !box.disabled) box.focus();
}

/** Where the user last clicked or moved the focus: the column beside the chat, or anywhere else. ⌘W closes a tab there. */
let lastArea: "side" | "main" = "main";
const noteArea = (event: Event) => {
  lastArea = event.target instanceof Element && event.target.closest('[data-pane="side"]') ? "side" : "main";
};

/** A chat saved with a message to reply to (a task's branch's first, or one the task sent it): its reply starts, as saved. */
async function replyAsSaved(threadId: string) {
  const chat = await import("./chat");
  // The last reply may still be closing (a spec's next one asked for as it ends, say): this one waits for it.
  for (let waited = 0; chat.replyGoing(threadId) && waited < 10_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
  const saved = (await api.getState()).threads.find((t) => t.id === threadId);
  if (saved?.messages.at(-1)?.role === "user") chat.replyAsSaved(saved);
}

async function agentChatFile(agentThread: AgentThread): Promise<FileUIPart> {
  const [messages, { chatFile }] = await Promise.all([api.readAgentThread(agentThread.agent, agentThread.id), import("./chatFile")]);
  return chatFile(agentThread, messages);
}

function listen<K extends keyof WindowEventMap>(type: K, handler: (event: WindowEventMap[K]) => void, capture = false) {
  window.addEventListener(type, handler, capture);
  return () => window.removeEventListener(type, handler, capture);
}

export function App() {
  const state = useAppState();
  return state ? <Shell state={state} /> : null;
}

function Shell({ state }: { state: AppState }) {
  // Each new project is a private repository on the user's GitHub: until they've signed in, the app is the page to sign in on.
  const account = useQuery(accountQuery).data;
  const aiSettings = useAiSettings();
  const setChatMode = useSetChatMode();
  const update = useUpdateState();
  const client = useQueryClient();
  const addProject = useAddProject();
  const confirm = useConfirm();
  const confirming = useConfirming();
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills, staleTime: Infinity }).data;
  const [chosenView, setView] = useState<View | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("account");
  // Settings opened from Invite people…, till it's closed: its invite link glows as it shows.
  const [glowInvite, setGlowInvite] = useState(false);
  const [projectSettingsFor, setProjectSettingsFor] = useState<string | null>(null);
  const [makingProjects, setMakingProjects] = useState<{ key: string; name: string }[]>([]);
  /** Each task's column beside the chat, by sideKey; NEW_TAB's, the boards' (it goes with the chat a box starts). */
  const [sides, setSides] = useState<Readonly<Record<string, Side>>>({});
  /** The places a box was on (by draftKey), till its chat's sent or it's moved: ⌃Tab goes on from a place's chats to its box. */
  const [boxPlaces, setBoxPlaces] = useState<ReadonlySet<string>>(() => new Set());
  // The tab each link opened beside each chat (by the chat's key and the link's address; its page's id, null while it's
  // made): clicked again, the link brings that tab to the front, as a browser goes to a page that's open.
  const linkTabs = useRef(new Map<string, { id: string | null }>());
  const [chatPane, setChatPane] = useState<HTMLDivElement | null>(null);
  const sidebarLayout = useDefaultLayout({ id: "sidebar", onlySaveAfterUserInteractions: true });

  // Until the user picks something, a new task on the first project's board; with no projects yet, every project's board
  // (its box's picker the way to one).
  const firstProject = state.projects.at(0)?.id;
  const view = useMemo((): View => chosenView ?? (firstProject ? { kind: "new", target: projectTarget(firstProject), send: null, files: [] } : { kind: "all" }), [chosenView, firstProject]);
  const viewRef = useRef(view);
  viewRef.current = view;
  const { thread, remote, at, place, task, project: atProject, branches, atPlace, board, taskRoot, inTask, agentChats, cwd } = useMemo(() => locate(state, view), [state, view]);
  // An agent chat as last found, so a new name or new messages show.
  const agentThreads = useAgentThreads(at?.projectId ?? null);
  const agentThread = view.kind === "agent" ? (agentThreads.find((t) => t.agent === view.thread.agent && t.id === view.thread.id) ?? view.thread) : undefined;
  const shownKey = thread ? thread.id : agentThread ? agentKey(agentThread) : null;
  // A board in Just me: the whole window tinted, so it's plain the next task won't be shared.
  const incognitoShown = useIncognito(board?.kind === "project" && board.project.repo ? board.project.id : undefined);
  const shownAgent = agentChats.find((a) => a.chat.id === thread?.id) ?? null;
  const sideKey = taskRoot?.id ?? shownKey ?? NEW_TAB;
  const side = sides[sideKey] ?? closedSide;
  const sidePanes = side.panes;
  const panes = useMemo(() => (cwd === null ? withoutFolder(sidePanes) : sidePanes), [sidePanes, cwd]);
  const sideShown = side.open && panes.side.length > 0;
  // Menus and tooltips opened in the chat's pane stay in it while the browser's beside it (a view drawn over the page, which
  // would hide them); else they go where there's room, a menu's submenu beside it as it's read, to its right.
  const popupBoundary = sideShown && panes.side.find((t) => t.key === panes.shown)?.kind === "browser" ? chatPane : null;
  const changeSide = (change: (side: Side) => Side, key = sideKey) =>
    setSides((all) => {
      const was = all[key] ?? closedSide;
      const next = change(was);
      return next === was ? all : { ...all, [key]: next };
    });
  const updatePanes = (change: (panes: Panes) => Panes, key = sideKey, open = false) =>
    changeSide((s) => {
      const panes = change(s.panes);
      return panes === s.panes && (s.open || !open) ? s : { open: s.open || open, panes };
    }, key);
  const openBeside = (change: (panes: Panes) => Panes, key = sideKey) => updatePanes(change, key, true);
  const hideSide = () => changeSide((s) => (s.open ? { ...s, open: false } : s));
  const closeSideTab = (key: string) => {
    if (isLoneNewTab(panes, key)) return hideSide();
    const tab = panes.side.find((t) => t.key === key);
    if (tab?.kind === "browser") void api.browserClose(tab.id);
    updatePanes((p) => closeSide(p, key));
  };

  // The chats shown last, the shown one first, each kept drawn (see KeptChats) while it's there.
  const keptIds = useRef<string[]>([]);
  if (thread && keptIds.current[0] !== thread.id) keptIds.current = [thread.id, ...keptIds.current.filter((id) => id !== thread.id)].slice(0, KEPT_CHATS);
  const kept = keptIds.current.filter((id) => state.threads.some((t) => t.id === id));
  const chatBoxes = useChatBoxes(kept);
  // The same array while they're the same: its messages don't draw again for each change elsewhere.
  const threadRequests = useMemo(() => {
    const mine = state.requests.filter((r) => r.threadId === thread?.id);
    return mine.length > 0 ? mine : noRequests;
  }, [state.requests, thread?.id]);
  const onBranches = state.threads.filter((t) => state.replying.includes(t.id) && branches.some((b) => b.path === t.worktreePath)).length;
  const agentsRunning = thread ? (state.subagents[thread.id] ?? 0) + (thread.worktreePath === task?.worktreePath ? onBranches : 0) : 0;

  /** Tabs' keys in the order they were shown, latest last (a box's too): where deleting the one shown goes back to. */
  const shownBefore = useRef<string[]>([]);
  const shownTab = shownKey ?? (view.kind === "new" ? NEW_TAB : null);
  useEffect(() => {
    if (shownTab) shownBefore.current = [...shownBefore.current.filter((key) => key !== shownTab), shownTab];
  }, [shownTab]);
  const placeChats = () => (place && atPlace ? placeTabs(state.threads, agentThread ? [agentThread] : [], place, shownKey).tabs : []);
  const markBox = (target: Target, on: boolean) =>
    setBoxPlaces((all) => {
      if (all.has(draftKey(target)) === on) return all;
      const next = new Set(all);
      if (on) next.add(draftKey(target));
      else next.delete(draftKey(target));
      return next;
    });
  const startNew = (target: Target, send: Box["send"] = null, files: FileUIPart[] = [], panes: Panes = noPanes) => {
    updatePanes(() => panes, NEW_TAB);
    markBox(target, true);
    setView({ kind: "new", target, send, files });
  };
  /** The board, its box at `target` as it was left, if it's there. */
  const showBoard = (target: Target) => (boxPlaces.has(draftKey(target)) ? setView({ kind: "new", target, send: null, files: [] }) : startNew(target));
  const openThread = (threadId: string) => setView({ kind: "thread", threadId });
  const editThread = (id: string, request: () => Promise<AppState>, change: (thread: Thread) => Thread) =>
    update(request, (s) => ({ ...s, threads: s.threads.map((t) => (t.id === id ? change(t) : t)) }));

  /** A chat started from a box: its page at once, quiet while its worktree and chat are made, the box emptied for the next. */
  const startChat = (target: Target, text: string, task: Made, box: Box) => {
    const from = view;
    const spec = aiSettings?.mode !== "legacy";
    const starting: View = { kind: "starting", title: box.send?.worktreeName || firstLine(text), target, spec };
    setView(starting);
    void (async () => {
      try {
        // The chat's code too, so the chat shows with its first reply started, not a frame before.
        const input = { ...target, text, files: box.files, spec, ...task, ...some("worktreeName", box.send?.worktreeName), ...some("model", aiSettings?.model) };
        const [{ state: next, threadId }, { chatFor }] = await Promise.all([api.createThread(input), import("./chat")]);
        client.setQueryData(stateKey, next);
        void client.invalidateQueries({ queryKey: ["status", target.projectId] });
        const made = next.threads.find((t) => t.id === threadId);
        // Its task keeps the column its board had (shown if it was), and the boards' is closed and empty again.
        const owner = made ? taskRootOf(next, made).id : threadId;
        setSides((all) => {
          const boards = all[NEW_TAB] ?? closedSide;
          return { ...all, [owner]: { open: boards.open || (all[owner] ?? closedSide).open, panes: boards.panes }, [NEW_TAB]: closedSide };
        });
        if (from.kind === "new") markBox(from.target, false);
        if (viewRef.current === starting) openThread(threadId);
        if (made && !spec) void chatFor(made).regenerate();
      } catch (err) {
        // Back where it was started, what was typed back in its box (unless something else has been typed there since).
        if (!draftOf(draftKey(target))) setDraft(draftKey(target), text);
        if (viewRef.current === starting) setView(from);
        report(err);
      }
    })();
  };
  /** What a box makes: on every project's board, in the project it's for, the model's pick (or none). */
  const makeTask = async (target: Target, text: string, task: NewTask, box: Box) => {
    const where = target;
    const made: Made = { visibility: task.visibility };
    // A PR reviewer or a recurring task, a project's: made, and its settings, which list them, open.
    const addToProject = async (add: (projectId: string) => Promise<AppState>) => {
      const { projectId } = where;
      if (!projectId) throw new Error("PR reviewers and recurring tasks are a project's: make one on its board.");
      await update(() => add(projectId));
      setProjectSettingsFor(projectId);
    };
    switch (task.kind) {
      case "run":
        return startChat(where, text, made, box);
      case "backlog": {
        const input = { ...where, text, files: box.files, spec: aiSettings?.mode !== "legacy", start: false, ...made, ...some("model", aiSettings?.model) };
        const { state: next } = await api.createThread(input);
        client.setQueryData(stateKey, next);
        if (box.files.length) setView((current) => (current?.kind === "new" ? { ...current, files: [] } : current));
        return;
      }
      case "reviewer":
        return addToProject((projectId) => api.addRepoReviewer({ projectId, name: "", instructions: text, runs: "pr" }));
      case "recurring":
        return addToProject((projectId) => api.addRecurring({ projectId, title: "", text, every: task.every, ...made }));
    }
  };
  const addAgent = () =>
    task &&
    void api.createAgent(task.worktreePath).then(({ state: next, threadId }) => {
      client.setQueryData(stateKey, next);
      openThread(threadId);
    }, report);
  /** An agent on a branch's ×: its branch deleted, asking first; if it was shown, its task's own chat shows. */
  const removeAgent = (projectId: string, branch: string) =>
    void (async () => {
      const root = taskRoot;
      const { label, detail } = await api.worktreeDeletion(projectId, branch);
      if (!(await confirm({ title: `Delete “${label}”?`, description: detail, action: "Delete", danger: true }))) return;
      const { state: next } = await api.deleteWorktree(projectId, branch);
      client.setQueryData(stateKey, next);
      void client.invalidateQueries({ queryKey: ["status", projectId] });
      if (thread?.worktreePath === branch && root) openThread(root.id);
    })().catch(report);
  /** The chat shown, deleted: the place's tab shown before it, else its neighbor, else its project's board. */
  const leaveChat = (threadId: string) => {
    if (threadId !== shownKey || !place || !atPlace) return;
    const tabs = placeChats();
    const i = tabs.findIndex((t) => t.key === threadId);
    const rest = tabs.filter((t) => t.key !== threadId);
    const before = [...shownBefore.current].reverse().find((key) => rest.some((t) => t.key === key));
    const next = rest.find((t) => t.key === before) ?? rest.at(i) ?? rest.at(i - 1);
    if (next?.kind === "chat") openThread(next.thread.id);
    else startNew(place.projectId ? projectTarget(place.projectId) : noProject);
  };
  /** ⌃Tab and ⌃⇧Tab: the place's tab after or before the one shown, around; on a board, its box's too. */
  const openNeighbor = (step: 1 | -1) => {
    if (!place) return;
    const tabs = placeChats();
    const keys = [...tabs.map((t) => t.key), ...(view.kind === "new" || boxPlaces.has(draftKey(place)) ? [NEW_TAB] : [])];
    const next = keys[(keys.indexOf(shownKey ?? NEW_TAB) + step + keys.length) % keys.length];
    const tab = tabs.find((t) => t.key === next);
    if (tab?.kind === "chat") openThread(tab.thread.id);
    else if (next === NEW_TAB && view.kind !== "new") setView({ kind: "new", target: place, send: null, files: [] });
  };
  const modeOf = (t: Thread): ChatMode => t.mode ?? aiSettings?.mode ?? "spec";
  /** A chat's own mode, shown at once, then saved; Spec makes it the app's too, which new chats start in. */
  const pickMode = (chat: Thread, mode: ChatMode) =>
    editThread(chat.id, () => api.setThreadMode(chat.id, mode), (t) => ({ ...t, mode })).then(() => {
      if (mode === "spec" && client.getQueryData(aiSettingsKey)?.mode !== "spec") setChatMode("spec");
    }, report);
  const skillFiles = (id: SkillId): FileUIPart[] => {
    const skill = skills?.find((s) => s.id === id);
    return skill ? [{ type: "file", mediaType: "text/markdown", filename: `${id}.md`, url: textDataUrl(skill.content, "text/markdown") }] : [];
  };
  /**
   * Has the worktree's agent do `text`, with `files`, as a new item of its spec: the chat shown, if it's there, else the one
   * there written in last. With none there, a box sends it (keeping what's open beside the chat shown, if it's there).
   */
  const instructIn = (projectId: string, worktreePath: string, text: string, files: FileUIPart[]) => {
    const there = (t: Thread | undefined): t is Thread => !!t && t.projectId === projectId && t.worktreePath === worktreePath && !t.archivedAt;
    const chat = there(thread) ? thread : state.threads.filter(there).sort((a, b) => b.updatedAt - a.updatedAt).at(0);
    const here = at?.projectId === projectId && at.worktreePath === worktreePath;
    if (!chat) return startNew({ projectId, worktreePath }, { id: Date.now(), text, worktreeName: "" }, files, here ? panes : noPanes);
    if (modeOf(chat) !== "spec") void update(() => api.setThreadMode(chat.id, "spec")).catch(report);
    void update(() => api.sendSpec(chat.id, text, files)).catch(report);
  };
  const showing = (shown: View | null, projectId: string, worktreePath?: string) => {
    const where = shown && (shown.kind === "new" || shown.kind === "thread" || shown.kind === "agent") ? placeOf(state, shown) : null;
    if (where?.projectId !== projectId) return false;
    return worktreePath === undefined || where.worktreePath === worktreePath || taskPlace(state.projects, where).worktreePath === worktreePath;
  };
  const toggleSide = () => (sideShown ? hideSide() : openBeside((p) => withFirstTab(cwd === null ? withoutFolder(p) : p)));
  const settingsAt = (section: SettingsSection) => {
    setSettingsSection(section);
    setSettingsOpen(true);
  };
  const newTask = () => {
    // The board of the chat shown: its project's, or No project's while it's in the sidebar (a chat in none, not
    // archived); else the first project's; with no projects yet, every project's, as at the start.
    const projectId = at?.projectId ?? state.projects.at(0)?.id ?? null;
    if (at && at.projectId === null && state.threads.some((t) => t.projectId === null && !t.archivedAt)) showBoard(noProject);
    else if (projectId) showBoard(projectTarget(projectId));
    else setView({ kind: "all" });
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>(".kanban .new-chat textarea")?.focus());
  };
  /** The board a page goes back to: its project's; a chat in no project's, No project's. Its name's before the page's title. */
  const backTo =
    view.kind === "new" ? null : atProject ? { name: atProject.name, target: projectTarget(atProject.id) } : at?.projectId === null ? { name: "No project", target: noProject } : null;
  const commands: Record<AppCommand, (inBrowser: boolean) => void> = {
    "next-chat": () => openNeighbor(1),
    "previous-chat": () => openNeighbor(-1),
    // The terminal's tab in front, the column shown; once it's there, the column hides.
    "toggle-terminal": () => {
      if (cwd === null) return;
      if (sideShown && panes.side.find((t) => t.key === panes.shown)?.kind === "terminal") hideSide();
      else openBeside((p) => openSide(p, "terminal"));
    },
    "toggle-side": toggleSide,
    "new-task": newTask,
    "new-agent": addAgent,
    // The column beside the chat, when it has the focus (a browser tab's page has it outside this page).
    "close-pane": (inBrowser) => {
      const pane = inBrowser ? "side" : document.activeElement?.closest<HTMLElement>("[data-pane]")?.dataset.pane;
      if (pane === "side" && sideShown && panes.shown) closeSideTab(panes.shown);
    },
    // The tab in front where the user is, beside the chat (in Files, the file in front); elsewhere a page goes back to its
    // board, as its Back does (a task's chats stay its).
    "close-tab": (inBrowser) => {
      const front = panes.side.find((t) => t.key === panes.shown);
      if (!((inBrowser || lastArea === "side") && sideShown && front)) {
        if (backTo) showBoard(backTo.target);
      } else if (front.kind === "files" && front.active) void closeFileTab(front.active, confirm, (file) => updatePanes((p) => closeFile(p, file)));
      else closeSideTab(front.key);
    },
  };

  const actions = useStableCallbacks({
    openKanban: (projectId: string | null) => startNew(projectId ? projectTarget(projectId) : noProject),
    /** Its row and its board at once, quiet while its folder (and its GitHub repository) is made; then the project's own. */
    createProject: (name: string, how: NewProjectKind) => {
      const key = `project:${Date.now()}:${Math.random()}`;
      const from = view;
      setMakingProjects((all) => [...all, { key, name }]);
      setView({ kind: "making-project", key });
      const done = (go: () => void) => {
        setMakingProjects((all) => all.filter((p) => p.key !== key));
        if (viewRef.current.kind === "making-project" && viewRef.current.key === key) go();
      };
      void api.createProject(name, how).then(
        ({ state: next, projectId, error }) => {
          client.setQueryData(stateKey, next);
          done(() => startNew(projectTarget(projectId)));
          if (error) report(new Error(error));
        },
        (err: unknown) => {
          done(() => setView(from));
          report(err);
        },
      );
    },
    addExistingProject: (path?: string) =>
      void addProject(path).then((projectId) => {
        if (projectId) startNew(projectTarget(projectId));
      }),
    openPendingProject: (key: string) => setView({ kind: "making-project", key }),
    openAll: () => setView({ kind: "all" }),
    openProjectSettings: (projectId: string) => setProjectSettingsFor(projectId),
    attachAgentChat: (agentThread: AgentThread) =>
      void agentChatFile(agentThread).then(
        (file) =>
          setView((current) => {
            const shown = current ?? view;
            return shown.kind !== "new" || shown.files.some((f) => f.filename === file.filename) ? shown : { ...shown, files: [...shown.files, file] };
          }),
        report,
      ),
    renameProject: (projectId: string, name: string) =>
      void update(() => api.renameProject(projectId, name), (s) => ({ ...s, projects: s.projects.map((p) => (p.id === projectId ? { ...p, name } : p)) })).catch(report),
    setProjectFolder: async (projectId: string, path?: string | null) => {
      const { state: next, error } = await api.setProjectFolder(projectId, path);
      client.setQueryData(stateKey, next);
      void client.invalidateQueries({ queryKey: ["status", projectId] });
      void client.invalidateQueries({ queryKey: ["agent-threads", projectId] });
      return error;
    },
    continueChat: (file: FileUIPart) => view.kind === "agent" && at && startNew(at, null, [file]),
    mergeBranches: (projectId: string, task: string) =>
      void (async () => {
        const project = state.projects.find((p) => p.id === projectId);
        const worktree = project?.worktrees.find((w) => w.path === task);
        const skill = (await client.ensureQueryData({ queryKey: ["skills"], queryFn: api.skills })).find((s) => s.id === "merge-worktrees");
        if (!project || !worktree || !skill) return;
        const message = skill.content.replaceAll("{branch}", worktree.branch ?? worktree.label).replaceAll("{base}", project.defaultBranch ?? "the default branch");
        instructIn(projectId, task, message.trim(), []);
      })().catch(report),
    archiveWorktree: (projectId: string, worktreePath: string) =>
      void (async () => {
        const worktree = state.projects.find((p) => p.id === projectId)?.worktrees.find((w) => w.path === worktreePath);
        if (!worktree) return;
        // With uncommitted changes, ask first (they stay in its folder either way), as the window has them: reading them
        // again here would leave its row a frame after its menu's gone.
        const status = client.getQueryData(statusQuery(projectId).queryKey)?.[worktreePath];
        const description = `This worktree has uncommitted changes (+${status?.added} −${status?.removed}). Are you sure you want to archive it?`;
        if (status && status.added + status.removed > 0 && !(await confirm({ title: `Archive “${worktree.label}”?`, description, action: "Archive" }))) return;
        if (showing(view, projectId, worktreePath)) startNew(projectTarget(projectId));
        const archive = (p: Project) => ({ ...p, worktrees: p.worktrees.filter((w) => w.path !== worktreePath), archived: [...p.archived, worktree] });
        await update(() => api.archiveWorktree(projectId, worktreePath, true), (s) => ({ ...s, projects: s.projects.map((p) => (p.id === projectId ? archive(p) : p)) }));
      })().catch(report),
    restoreWorktree: (projectId: string, worktreePath: string) => void update(() => api.archiveWorktree(projectId, worktreePath, false)).catch(report),
    unarchive: (threadId: string) => void update(() => api.archiveThread(threadId, false)).catch(report),
    openChat: (threadId: string) => {
      const chat = state.threads.find((t) => t.id === threadId);
      if (!chat) return;
      if (chat.archivedAt) void editThread(chat.id, () => api.archiveThread(chat.id, false), (t) => withoutKey(t, "archivedAt")).catch(report);
      openThread(threadId);
    },
    /** Nothing on disk goes: a project with a folder comes back, chats and all, when that folder's added again. */
    removeProject: (projectId: string) =>
      void (async () => {
        const project = state.projects.find((p) => p.id === projectId);
        const description = "Are you sure you want to remove this project from the sidebar?";
        if (!project || !(await confirm({ title: `Remove “${project.name}”?`, description, action: "Remove" }))) return;
        // What's shown there goes with it, not after: the first project's board, as at the start.
        setView((current) => (showing(current, projectId) ? null : current));
        await update(
          () => api.removeProject(projectId),
          (s) => ({ ...s, projects: s.projects.filter((p) => p.id !== projectId), threads: s.threads.filter((t) => t.projectId !== projectId) }),
        );
      })().catch(report),
    deleteWorktree: (projectId: string, worktreePath: string) =>
      void (async () => {
        const { label, detail } = await api.worktreeDeletion(projectId, worktreePath);
        if (!(await confirm({ title: `Delete “${label}”?`, description: detail, action: "Delete", danger: true }))) return;
        try {
          const { state: next, deleted } = await api.deleteWorktree(projectId, worktreePath);
          client.setQueryData(stateKey, next);
          if (deleted) setView((current) => (showing(current, projectId, worktreePath) ? { kind: "new", target: projectTarget(projectId), send: null, files: [] } : current));
        } catch (err) {
          void client.invalidateQueries({ queryKey: stateKey });
          showError(`Couldn’t delete “${label}”`, err);
        } finally {
          void client.invalidateQueries({ queryKey: ["status", projectId] });
        }
      })().catch(report),
    finishRename: (threadId: string, title: string | null) =>
      title && void editThread(threadId, () => api.renameThread(threadId, title), (t) => ({ ...t, title })).catch(report),
    remove: (threadId: string) => {
      const gone = state.threads.find((t) => t.id === threadId);
      if (!gone) return;
      void (async () => {
        if (!(await confirm({ title: `Delete “${gone.title}”?`, description: "This can’t be undone.", action: "Delete", danger: true }))) return;
        const next = await api.deleteThread(threadId);
        leaveChat(gone.id);
        client.setQueryData(stateKey, next);
      })().catch(report);
    },
    reorder: (ids: string[]) =>
      void update(
        () => api.reorder("project", null, ids),
        (s) => ({ ...s, projects: [...s.projects].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) }),
      ).catch(report),
    openSettings: () => setSettingsOpen(true),
    openShare: () => {
      setGlowInvite(true);
      settingsAt("share");
    },
    openApiKeys: () => settingsAt("providers"),
    switchTeam: (teamId: string) => void api.switchTeam(teamId).then(() => client.invalidateQueries({ queryKey: stateKey }), report),
    newTask,
    answer: (id: string, answer: RequestAnswer) => void api.answerRequest(id, answer).catch(report),
    runCommand: (command: string) => {
      if (!cwd) return;
      openBeside((p) => openSide(p, "terminal"));
      void api.terminalRun(cwd, command).catch(report);
    },
    /** A file a reply linked: its tab beside the chat, at the line, for the task shown now, wherever the user is once it's read. */
    openFile: (file: string, line: number | null) => {
      const key = sideKey;
      openWhenRead(client, file, () => openBeside((p) => openFile(p, file, line), key));
    },
    /** A pull request in a PR tab beside the chat shown, any other page in a browser tab of its own; either way in front. */
    openUrl: (url: string) => {
      if (PR_URL.test(url)) return openBeside((p) => openSide(p, "pr", url));
      const owner = sideKey;
      const link = `${owner}\n${address(url)}`;
      const made = linkTabs.current.get(link);
      // Open already beside this chat (the tab this link opened, or another on its page): that tab to the front. Still being
      // made (a double click's second): it shows once it's made.
      const tabs = (sides[owner] ?? closedSide).panes.side.flatMap((t) => (t.kind === "browser" ? [t] : []));
      const open = tabs.find((t) => t.id === made?.id) ?? tabs.find((t) => address(client.getQueryData<BrowserState>(["browser", t.id])?.url ?? "") === address(url));
      openBeside((p) => (open && made?.id !== null ? { ...p, shown: open.key } : p));
      if (open || made?.id === null) return;
      const tab: { id: string | null } = { id: null };
      linkTabs.current.set(link, tab);
      void api.browserOpen(shownKey).then(
        (id) => {
          tab.id = id;
          void api.browserNavigate(id, url).catch(() => {});
          updatePanes((p) => openBrowser(p, id), owner);
        },
        (err: unknown) => {
          linkTabs.current.delete(link);
          report(err);
        },
      );
    },
    openAttachment: (file: FileUIPart) => openBeside((p) => openFile(p, attachmentKey(file), null)),
    /** What a chat's agent opens beside it, in its task's column, wherever the user is when it does. */
    openBesideChat: (threadId: string, change: (panes: Panes) => Panes) => {
      const chat = state.threads.find((t) => t.id === threadId);
      openBeside(change, chat ? taskRootOf(state, chat).id : threadId);
    },
    command: (command: AppCommand, inBrowser: boolean) => commands[command](inBrowser),
  });
  const sideActions = useStableCallbacks({
    show: (key: string) => updatePanes((p) => (p.shown === key ? p : { ...p, shown: key })),
    update: (change: (panes: Panes) => Panes) => updatePanes(change),
    close: closeSideTab,
    /** The new tab `key` a browser tab, its page made first, for the task shown now, wherever the user is by then. */
    openBrowser: (key: string) => {
      const owner = sideKey;
      void api.browserOpen(shownKey).then((id) => updatePanes((p) => chooseBrowser(p, key, id), owner), report);
    },
  });

  useEffect(() => {
    const offs = [
      // A reply started or ended, or a tool call started or stopped waiting: the state's read again; now too, for what
      // changed while the window read what it first shows.
      on("state:changed", () => void client.invalidateQueries({ queryKey: stateKey })),
      on("worktree:changed", (worktree) => refreshWorktree(client, worktree)),
      on("browser:state", (id, browser) => client.setQueryData(["browser", id], browser)),
      on("panel:show", (_panel, threadId) => actions.openBesideChat(threadId, (p) => openSide(p, "terminal"))),
      on("browser:opened", (threadId, id) => actions.openBesideChat(threadId, (p) => openBrowser(p, id))),
      on("browser:closed", (id) => setSides((all) => withoutBrowser(all, id))),
      on("chat:open", (threadId) => actions.openChat(threadId)),
      on("chat:reply", (threadId) => void replyAsSaved(threadId).catch(report)),
      on("settings:open", () => setSettingsOpen(true)),
      on("app:command", (command, inBrowser) => actions.command(command, inBrowser)),
      listen("pointerdown", noteArea, true),
      listen("focusin", noteArea, true),
      listen("keydown", typeIntoChat, true),
      // A web link clicked anywhere opens beside the chat; ⌘-clicked (Ctrl, off a Mac), in the system's browser.
      listen("click", (event) => {
        const href = event.target instanceof Element ? event.target.closest("a[href]")?.getAttribute("href") : null;
        if (!href || !/^https?:\/\//i.test(href) || event.defaultPrevented || event.button !== 0) return;
        event.preventDefault();
        if (platform === "darwin" ? event.metaKey : event.ctrlKey) void api.openExternal(href).catch(report);
        else actions.openUrl(href);
      }),
      listen("void:open-link", ({ detail }) => (detail.outside ? void api.openExternal(detail.url).catch(report) : actions.openUrl(detail.url))),
      listen("void:open-chat", ({ detail }) => actions.openChat(detail)),
    ];
    void client.invalidateQueries({ queryKey: stateKey });
    return () => {
      for (const off of offs) off();
    };
  }, [client, actions]);

  // Signed out of GitHub (Settings' Disconnect): the page to sign in on, Settings shut, so signing in again is the app.
  if (account?.signedIn === false && settingsOpen) setSettingsOpen(false);
  if (account && !account.signedIn) return <SignIn account={account} />;

  // Over a task with one of its agents shown, its Swarm manager tab is its own chat's.
  const headerChat = shownAgent && taskRoot ? taskRoot : thread;
  const headerMode: ChatMode = headerChat ? modeOf(headerChat) : agentThread ? "legacy" : (aiSettings?.mode ?? "spec");
  const headerTab = headerMode === "spec" ? "spec" : "chat";
  const showManager = (chat: Thread, mode: ChatMode) => {
    if (shownAgent) openThread(chat.id);
    if (modeOf(chat) !== mode) void pickMode(chat, mode);
  };
  // Right-clicked, the chat's tab switches it to its other mode; with no chat of the app's shown, the mode new chats start
  // in. Another agent's chat is a chat, only.
  const otherMode: ChatMode = headerMode === "spec" ? "legacy" : "spec";
  const modeMenu: MenuEntry[] | null =
    !headerChat && agentThread
      ? null
      : [{ label: otherMode === "spec" ? "Spec mode" : "Chat mode", run: () => (headerChat ? showManager(headerChat, otherMode) : setChatMode(otherMode)) }];
  const setReviewer = (chat: Thread, on: boolean) => void update(() => api.setReviewer(chat.id, on)).catch(report);
  /** A reviewer saved to its project's repo, one of every swarm's there, run here (local) or on every pull request (pr). */
  const saveReviewer = (chat: Thread, runs: "local" | "pr") =>
    void update(() => api.saveReviewer(chat.id, runs)).catch((err: unknown) => showError("Couldn’t save it to the repo", err));
  const saved = (chat: Thread, runs: "local" | "pr") => !!chat.repoReviewer && runs === (chat.cloudBot ? "pr" : "local");
  // A reviewer: saved to the repo, or an agent again. An agent no one's written to yet: made a reviewer.
  const agentMenu = (chat: Thread): MenuEntry[] | null => {
    if (chat.role === "agent" && chat.messages.length === 0) return [{ label: "Make reviewer", run: () => setReviewer(chat, true) }];
    if (chat.role !== "reviewer") return null;
    const runs: MenuEntry[] = [{ label: "Run on every swarm, here", checked: saved(chat, "local"), run: () => saveReviewer(chat, "local") }];
    if (state.cloud.available) runs.push({ label: "Run on every pull request", checked: saved(chat, "pr"), run: () => saveReviewer(chat, "pr") });
    return [{ label: "Save to repo", submenu: runs }, { label: "Make agent", run: () => setReviewer(chat, false) }];
  };
  // In a repository, a task's agents: a tab each (Agent 1, 2…, a subtask by its title), then its reviewers', + for another.
  let agentCount = 0;
  const reviewers = agentChats.filter((a) => a.chat.role === "reviewer");
  const agentTabs = [...agentChats.filter((a) => a.chat.role !== "reviewer"), ...reviewers].map(
    ({ key, branch, chat }): AgentTab => ({
      key,
      label: chat.role === "reviewer" ? `Reviewer ${reviewers.findIndex((r) => r.key === key) + 1}` : chat.role === "subtask" ? chat.title : `Agent ${++agentCount}`,
      onPick: () => openThread(chat.id),
      // A branch's agent goes with its branch, one working here with its chat: asking first, either way.
      onClose: () => (branch && task ? removeAgent(task.projectId, branch.path) : actions.remove(chat.id)),
      ...some("reviewer", chat.role === "reviewer" ? { cloud: !!chat.cloudBot, ...some("review", chat.review) } : null),
      ...some("menu", agentMenu(chat)),
    }),
  );
  // Back, at the very left of the bar under its title bar (docs/design.md, Back), as the project's name over its title goes.
  const backButton = backTo && (
    <Tip label={`Back to ${backTo.name}`}>
      <button type="button" className="icon-button bar-back" aria-label={`Back to ${backTo.name}`} onClick={() => showBoard(backTo.target)}>
        <ArrowLeft size={16} />
      </button>
    </Tip>
  );
  const crumb = backTo && (
    <>
      <button type="button" className="crumb" onClick={() => showBoard(backTo.target)}>
        {backTo.name}
      </button>
      <ChevronRight size={14} className="crumb-sep" aria-hidden />
    </>
  );
  // The task's next step, over the input box, in its branches too: not over a box that will make a worktree.
  const suggestion = atPlace && task && (
    <PrSuggestion
      projectId={task.projectId}
      task={task.worktreePath}
      branches={branches}
      actions={{
        mergeBranches: () => actions.mergeBranches(task.projectId, task.worktreePath),
        createPr: () => instructIn(task.projectId, task.worktreePath, "Create a PR", skillFiles("create-pr")),
        mergePr: (number) => instructIn(task.projectId, task.worktreePath, `Merge PR #${number}`, skillFiles("merge-pr")),
      }}
    />
  );
  // Kept in the window's top right corner: in the chat's header while the column's hidden, else in the column's.
  const toggles = (
    <div className="panel-toggles">
      <Tip label={<>Side panel<span className="tip-keys">{platform === "darwin" ? "⌥⌘B" : "Ctrl+Alt+B"}</span></>}>
        <button type="button" className={clsx("icon-button", sideShown && "on")} aria-label="Side panel" aria-pressed={sideShown} onClick={toggleSide}>
          <PanelRight size={16} />
        </button>
      </Tip>
    </div>
  );
  // Every project's board's box: in the project picked in it, at first the one last written to.
  const box: Box = view.kind === "new" ? view : { target: view.kind === "all" ? (view.pick ?? lastProject(state)) : noProject, send: null, files: [] };
  const settingsProject = state.projects.find((p) => p.id === projectSettingsFor);
  // A backlog task starts as it's written to: its worktree first, then what was sent.
  const sendTo = (chat: Thread, request: () => Promise<AppState>) =>
    update(async () => {
      if (chat.unassigned) await api.startThread(chat.id);
      return request();
    });

  return (
    <>
      <Group
        orientation="horizontal"
        className={clsx("app", incognitoShown && "incognito")}
        defaultLayout={sidebarLayout.defaultLayout}
        onLayoutChanged={sidebarLayout.onLayoutChanged}
      >
        <Panel id="sidebar" defaultSize="264px" minSize="200px" maxSize="480px" groupResizeBehavior="preserve-pixel-size">
          <Sidebar state={state} shown={board} pending={makingProjects} pendingShown={view.kind === "making-project" ? view.key : null} actions={actions} />
        </Panel>
        <Separator className="split-handle" />
        <Panel id="main" minSize="400px">
          <main className="main">
            {board && (
              <Kanban
                state={state}
                scope={board}
                composer={
                  <NewChat
                    key={box.send?.id}
                    state={state}
                    suggestion={suggestion}
                    target={box.target}
                    send={box.send?.text ?? null}
                    files={box.files}
                    onAddFiles={(added) =>
                      setView((current) => {
                        const shown = current ?? view;
                        return shown.kind === "new" ? { ...shown, files: [...shown.files, ...added] } : shown;
                      })
                    }
                    onContinue={actions.attachAgentChat}
                    onRemoveFile={(file) => setView((current) => (current?.kind === "new" ? { ...current, files: current.files.filter((f) => f !== file) } : current))}
                    // Keeps what it sends and the files: picking another place doesn't reset the box.
                    onTargetChange={(target) => {
                      // On every project's board, it stays: its box in the project picked.
                      if (view.kind === "all") return setView({ kind: "all", pick: target });
                      if (view.kind === "new") {
                        markBox(view.target, false);
                        markBox(target, true);
                      }
                      setView({ kind: "new", ...box, target });
                    }}
                    projectPicker={view.kind === "all"}
                    onOpenSettings={actions.openApiKeys}
                    onSubmit={(target, text, task) => makeTask(target, text, task, box)}
                  />
                }
                onOpen={(chat) => actions.openChat(chat.id)}
                onStart={(chat) =>
                  // Out of the Backlog, its agent at work, at once.
                  void update(
                    () => api.startThread(chat.id),
                    (s) => ({ ...s, threads: s.threads.map((t) => (t.id === chat.id ? withoutKey(t, "unassigned") : t)), replying: [...s.replying, chat.id] }),
                  ).catch(report)
                }
                onOpenRemote={(task) => setView({ kind: "remote", taskId: task.id })}
                onOpenSettings={actions.openProjectSettings}
                onRenameProject={actions.renameProject}
                actions={actions}
              />
            )}
            {view.kind === "remote" &&
              (remote ? (
                <RemoteTaskPage task={remote} crumb={crumb} back={backButton} />
              ) : (
                <div className="remote-task">
                  <EmptyState>No longer shared</EmptyState>
                </div>
              ))}
            {(view.kind === "starting" || view.kind === "making-project") && (
              <div className="page-pending">
                <header className="bar page-title">
                  {view.kind === "starting" && crumb}
                  <span className="bar-title">{view.kind === "starting" ? view.title : (makingProjects.find((p) => p.key === view.key)?.name ?? "")}</span>
                </header>
                {view.kind === "starting" && (
                  <header className="bar main-header">
                    {backButton}
                    <MainTabs manager mode={view.spec ? "spec" : "chat"} view={view.spec ? "spec" : "chat"} onChange={() => {}} />
                  </header>
                )}
                <div className="page-loading" role="status" aria-label={view.kind === "starting" ? "Starting it" : "Making it"}>
                  <LoaderCircle size={14} className="spin" />
                </div>
              </div>
            )}
            {(view.kind === "thread" || view.kind === "agent") && (
              <OpenAttachment.Provider value={actions.openAttachment}>
                <header className="bar page-title">
                  {crumb}
                  <NameIn id={taskRoot?.id ?? thread?.id ?? agentThread?.id ?? ""} className="bar-title" text={taskRoot?.title ?? thread?.title ?? agentThread?.title ?? "New chat"} />
                </header>
                <Group orientation="horizontal" className="main-split">
                  {/* Menus and tooltips opened in the chat's pane stay in it while the browser's beside it (popupBoundary). */}
                  <Panel id="chat" minSize="360px" className="main-pane" elementRef={setChatPane}>
                    <PopupBoundary.Provider value={popupBoundary}>
                      <Group orientation="vertical" className="chat-split">
                        <Panel id="conversation" minSize="160px" className="conversation">
                          <header className="bar main-header">
                            {backButton}
                            <MainTabs
                              manager={!!headerChat || !agentThread}
                              mode={headerTab}
                              view={shownAgent ? agentTabValue(shownAgent.key) : headerTab}
                              {...some("menu", modeMenu)}
                              onChange={(tab) => headerChat && showManager(headerChat, tab === "spec" ? "spec" : "legacy")}
                              {...(inTask && { agents: agentTabs, onAddAgent: addAgent })}
                            />
                            {!sideShown && toggles}
                          </header>
                          <ChatPlace box={thread ? (chatBoxes.get(thread.id) ?? null) : null} />
                          {!thread && agentThread && (
                            <Suspense fallback={null}>
                              <AgentThreadView
                                key={agentKey(agentThread)}
                                thread={agentThread}
                                onRun={actions.runCommand}
                                onOpenFile={actions.openFile}
                                onContinue={actions.continueChat}
                                suggestion={suggestion}
                              />
                            </Suspense>
                          )}
                        </Panel>
                      </Group>
                    </PopupBoundary.Provider>
                  </Panel>
                  {sideShown && (
                    <>
                      <Separator className="split-handle" />
                      <Panel id="side" defaultSize="45%" minSize="280px">
                        <Suspense fallback={<div className="bar side-tabs">{toggles}</div>}>
                          {/* The page is a native view drawn over the app: it hides while a dialog's open. */}
                          <SidePanel
                            panes={panes}
                            toggles={toggles}
                            cwd={cwd}
                            projectId={at?.projectId ?? null}
                            browserVisible={!settingsOpen && !confirming}
                            actions={sideActions}
                          />
                        </Suspense>
                      </Panel>
                    </>
                  )}
                </Group>
              </OpenAttachment.Provider>
            )}
            {/* The chats kept drawn, out of the page but the shown one's, which ChatPlace puts in it; after it, so its box is in it first. */}
            <OpenAttachment.Provider value={actions.openAttachment}>
              <PopupBoundary.Provider value={popupBoundary}>
                <KeptChats boxes={chatBoxes} kept={kept}>
                  {(id) => {
                    const chat = state.threads.find((t) => t.id === id);
                    const shown = chat?.id === thread?.id;
                    return (
                      chat && (
                        <Suspense fallback={null}>
                          <ThreadView
                            thread={chat}
                            mode={modeOf(chat)}
                            requests={shown ? threadRequests : noRequests}
                            agentsRunning={shown ? agentsRunning : 0}
                            since={state.replyingSince[chat.id]}
                            onAnswer={actions.answer}
                            onRun={chat.worktreePath !== null ? actions.runCommand : undefined}
                            onOpenFile={actions.openFile}
                            onSend={(text, files) => sendTo(chat, () => api.sendMessage(chat.id, text, files))}
                            onSendSpec={(text, files) => sendTo(chat, () => api.sendSpec(chat.id, text, files))}
                            onModelChange={(model) => void editThread(chat.id, () => api.setThreadModel(chat.id, model), (t) => ({ ...t, model })).catch(report)}
                            onOpenSettings={actions.openApiKeys}
                            suggestion={shown ? suggestion : undefined}
                            onMakeReviewer={() => setReviewer(chat, true)}
                          />
                        </Suspense>
                      )
                    );
                  }}
                </KeptChats>
              </PopupBoundary.Provider>
            </OpenAttachment.Provider>
          </main>
        </Panel>
      </Group>
      <SettingsModal
        open={settingsOpen}
        onOpenChange={(open) => {
          setSettingsOpen(open);
          if (!open) setGlowInvite(false);
        }}
        section={settingsSection}
        glowInvite={glowInvite}
        onSectionChange={setSettingsSection}
        state={state}
        actions={actions}
      />
      {settingsProject && (
        <ProjectSettingsModal
          project={settingsProject}
          onClose={() => setProjectSettingsFor(null)}
          onRename={(name) => actions.renameProject(settingsProject.id, name)}
          onSetFolder={(path) => actions.setProjectFolder(settingsProject.id, path)}
        />
      )}
    </>
  );
}
