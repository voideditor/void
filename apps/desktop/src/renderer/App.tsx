import clsx from "clsx";
import { ArrowLeft, ChevronRight, LoaderCircle } from "lucide-react";
import { Suspense, useMemo, useRef, useState, type ReactNode } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import { Group, Panel, Separator, useDefaultLayout, useGroupRef, usePanelRef, type Layout } from "react-resizable-panels";
import { agentsAtWork, atWork } from "../shared/kanban";
import type { AppState, ChatMode, Thread, UserRequest, WorkItem } from "../shared/types";
import { api } from "./api";
import { OpenAttachment } from "./attachmentFiles";
import { ImageViewer, useWindowDrops } from "./FileCards";
import { KeptBots } from "./BotPage";
import { BoardColumn, boardState, PanelToggles, useRowWidths } from "./BoardColumn";
import { agentKey, agentTabValue, MainTabs } from "./ChatTabs";
import { agentTabs, linesOf } from "./taskTabs";
import { useConfirming } from "./ConfirmDialog";
import { useConnectingGitHub } from "./ConnectGitHub";
import { useIncognito } from "./incognito";
import { Kanban, TaskFacts, type Scope } from "./Kanban";
import { ChatPlace, KeptChats, useKeptChats } from "./KeptChats";
import { NewChat } from "./NewChat";
import { PopupBoundary } from "./popups";
import { ShipButton, ShipTag, type PrPlace, type PrTab } from "./ShipButton";
import { answer, editThread, renameProject, setProjectFolder, setUpFolder, updateState, useAppState, useProjectStatus } from "./queries";
import { RemoteTaskPage } from "./RemoteTask";
// After RemoteTask, as the stylesheets go: the chat's before Settings'.
import { InviteDialog } from "./InviteDialog";
import { SettingsModal } from "./SettingsModal";
import { ProjectSettingsModal } from "./settings/ProjectSettings";
import { SetUp } from "./SetUp";
import { useTeamsRead } from "./settings/ShareSettings";
import { useShell, type Box, type Shell as ShellModel, type View } from "./shell";
import { useShellActions, type ShellActions, type SideActions } from "./shellActions";
import { columnOf, KeptSideChats, KeptSideTabs, keptTabId, shownSideChats, SIDE_WIDTH, useKeptTabs, type KeptTabs } from "./SideChats";
import { KeptPlace } from "./kept";
import { openRunning, shownTabs } from "./sideTabs";
import { Sidebar } from "./Sidebar";
import { Tip } from "./Tip";
import { EmptyState } from "./ui/EmptyState";
import { NameIn } from "./ui/NameIn";
import "./panels.css";
import { pastMerge, useSeen } from "./seen";
import { restoreOf } from "./boardStatus";
import { readChangesOf, useChangesFirst } from "./changesFirst";

// Loaded once the window's first idle, so they draw at once from then on (`lazy` alone waits on the import even once it's
// loaded, its fallback up for 300ms).
const ThreadView = lazyWithPreload(() => import("./ThreadView").then((m) => ({ default: m.ThreadView })));
const AgentThreadView = lazyWithPreload(() => import("./AgentThreadView").then((m) => ({ default: m.AgentThreadView })));
const SidePanel = lazyWithPreload(() => import("./Panes").then((m) => ({ default: m.SidePanel })));
requestIdleCallback(() => {
  for (const view of [ThreadView, AgentThreadView, SidePanel]) void view.preload();
});

const noRequests: UserRequest[] = [];
const noWork: WorkItem[] = [];

export function App() {
  const state = useAppState();
  return state ? <Shell state={state} /> : null;
}

interface PageProps {
  shell: ShellModel;
  actions: ShellActions;
  suggestion: ReactNode;
}

interface ChatProps {
  sideActions: SideActions;
  kept: ReturnType<typeof useKeptChats>;
  /** The side chats kept drawn (SideChats.tsx): the one in front goes in its column. */
  sideKept: ReturnType<typeof useKeptChats>;
  /** The other tabs beside chats kept drawn as they were left (useKeptTabs): the one in front goes in its column. */
  tabsKept: KeptTabs;
  chatPane: HTMLDivElement | null;
  onChatPane: (pane: HTMLDivElement | null) => void;
}

/**
 * Menus and tooltips opened in the chat's pane stay in it while the browser's beside it (a view drawn over the page, which
 * would hide them); else they go where there's room, a menu's submenu beside it as it's read, to its right.
 */
const popupBoundaryOf = ({ sideShown, panes }: ShellModel, chatPane: HTMLDivElement | null) => (sideShown && shownTabs(panes).some((t) => t.kind === "browser") ? chatPane : null);

function Shell({ state }: { state: AppState }) {
  const shell = useShell(state);
  const { actions, sideActions } = useShellActions(shell);
  const sidebarLayout = useDefaultLayout({ id: "sidebar", onlySaveAfterUserInteractions: true });
  const [chatPane, onChatPane] = useState<HTMLDivElement | null>(null);
  const { view } = shell;
  // A board in Just me (All projects', for its box's project): the whole window tinted, so it's plain the next task won't be shared.
  const incognito = useIncognito(shell.justMeFor ?? undefined);
  const kept = useKeptChats(shell.thread?.id, state.threads);
  const sideKept = useKeptChats(shownSideChats(shell), state.threads);
  const tabsKept = useKeptTabs(shell);
  useTeamsRead(state.cloud);
  // Files dropped anywhere on the window go to the box they're for (Attachments).
  useWindowDrops();
  // Over the input box, the task's green button: what's done with its work (ShipButton).
  const page = { shell, actions, suggestion: shipSuggestion(shell, actions) };
  return (
    <>
      <Group orientation="horizontal" className={clsx("app", incognito && "incognito")} defaultLayout={sidebarLayout.defaultLayout} onLayoutChanged={sidebarLayout.onLayoutChanged}>
        <Panel id="sidebar" defaultSize="264px" minSize="200px" maxSize="480px" groupResizeBehavior="preserve-pixel-size">
          <Sidebar state={state} shown={shell.here} pending={shell.makingProjects} pendingShown={view.kind === "making-project" ? view.key : null} naming={shell.naming !== null} actions={actions} />
        </Panel>
        <Separator className="split-handle" />
        <Panel id="main" minSize="400px">
          <main className="main">
            <Page {...page} sideActions={sideActions} kept={kept} sideKept={sideKept} tabsKept={tabsKept} chatPane={chatPane} onChatPane={onChatPane} />
            <KeptBots shell={shell} crumb={<Crumb shell={shell} />} back={<Back shell={shell} />} />
            {/* The chats kept drawn, out of the page but the shown one's, which ChatPlace puts in it; after it, so its box is in it first. */}
            <OpenAttachment.Provider value={actions.openAttachment}>
              <PopupBoundary.Provider value={popupBoundaryOf(shell, chatPane)}>
                <KeptThreads {...page} kept={kept} />
              </PopupBoundary.Provider>
            </OpenAttachment.Provider>
            <KeptSideChats shell={shell} actions={actions} kept={sideKept} />
            <KeptSideTabs shell={shell} actions={actions} sideActions={sideActions} kept={tabsKept} />
          </main>
        </Panel>
      </Group>
      <Dialogs {...page} />
      <ImageViewer />
    </>
  );
}

function Page(props: PageProps & ChatProps) {
  const { shell, actions } = props;
  const { view, board, box } = shell;
  const boards = useMemo(() => boardState(shell.state), [shell.state]);
  switch (view.kind) {
    case "new":
    case "all":
      return board && box && <Kanban state={boards} scope={board} justMeFor={shell.justMeFor} actions={actions} composer={<BoardBox {...props} scope={board} box={box} />} />;
    case "remote":
      return <RemotePage taskId={view.taskId} {...props} />;
    // Kept as it was left, as the last few are (KeptBots).
    case "bot":
      return null;
    case "making-project":
      return <PendingPage view={view} {...props} />;
    case "thread":
    case "agent":
      return <ChatPage {...props} />;
  }
}

/** A board's box; a team's project not on this computer has Set up in its place. */
/** The board's box: no task's green button over it (it's a task's chat's), a worktree picked in it or not. */
function BoardBox({ scope, box, shell, actions }: PageProps & ChatProps & { scope: Scope; box: Box }) {
  if (scope.kind === "project" && scope.project.remote) {
    const { id } = scope.project;
    return <SetUp onSetUp={(how) => actions.setUpProject(id, how)} />;
  }
  return <NewChat key={box.send?.id} shell={shell} box={box} actions={actions} suggestion={null} />;
}

/**
 * The shown task, for its green button: its place, and whether its turn's over (atWork: none of its chats, its agents' too,
 * at work or stopped on an approval). One that ended waiting on your words is over: your step pops up all the same.
 */
function prPlaceOf({ atPlace, task, state }: ShellModel): PrPlace | null {
  if (!atPlace || !task) return null;
  const paths = [task.worktreePath, ...task.branches.map((b) => b.path)];
  const chats = state.threads.filter((t) => t.worktreePath !== null && paths.includes(t.worktreePath) && !t.archivedAt);
  const done = !atWork(chats, { replying: new Set(state.replying), requests: state.requests, subagents: state.subagents });
  return { projectId: task.projectId, task: task.worktreePath, branches: task.branches, done };
}

/**
 * The tab shown, for its green button (ShipButton): the Swarm Manager's (the task's worktree, its changes and every agent's
 * branch's), or an agent's (its own worktree, its name as its tab says it); none for a reviewer's, or an agent with no
 * worktree (the mode's tag alone: ShipTag).
 */
function prTabOf(shell: ShellModel, place: PrPlace | null): PrTab | null {
  if (!place) return null;
  const { shownAgent } = headerOf(shell);
  if (!shownAgent) return { key: place.task, worktree: place.task, paths: [place.task, ...place.branches.map((b) => b.path)], task: place.task, agent: null, idle: place.done };
  const worktree = shownAgent.branch?.path ?? shownAgent.chat.worktreePath;
  if (shownAgent.chat.role === "reviewer" || !worktree) return null;
  const { id } = shownAgent.chat;
  const agents = (shell.agentChats ?? []).filter((a) => a.chat.role !== "reviewer");
  const idle = !shell.state.replying.includes(id) && !shell.state.requests.some((r) => r.threadId === id);
  return { key: id, worktree, paths: [worktree], task: place.task, agent: `Agent ${agents.indexOf(shownAgent) + 1}`, idle };
}

/** A task not started yet (Backlog's), in a repository: its worktree's made as it's first written to. */
const unstarted = ({ thread, state }: ShellModel): boolean => thread?.unassigned === true && state.projects.some((p) => p.id === thread.projectId && p.git);

/**
 * The tab shown's green button, over the input box of a task in a repository (ShipButton), in its branches too; a tab with
 * no work of its own to ship (a reviewer's, an agent's whose worktree isn't made yet, a task not started), the mode's tag on
 * its box all the same (ShipTag). Never over a board's box.
 */
function shipSuggestion(shell: ShellModel, actions: ShellActions) {
  const place = prPlaceOf(shell);
  const tab = prTabOf(shell, place);
  if (place && tab) return <ShipButton key={tab.key} projectId={place.projectId} tab={tab} ship={shell.state.ship} actions={actions} />;
  return place || unstarted(shell) ? <ShipTag ship={shell.state.ship} /> : null;
}

/**
 * Back, at the very left of the bar under its title bar (docs/design.md, Back): to the page a link on it opened this one
 * from, if one did; else to All projects if the page was opened from there, else as the project's name over its title goes.
 */
function Back({ shell: { back, behind, allBoard, goBack } }: { shell: ShellModel }) {
  // A page with neither (a shared task of a project not here) has none.
  const board = back && (allBoard ? "All projects" : back.name);
  const to = behind?.name ?? board;
  // Its tooltip under it, as every one in this bar is: over it would cover the title bar's words.
  return (
    to !== null && (
      <Tip label={`Back to ${to}`} side="bottom">
        <button type="button" className="icon-button bar-back" aria-label={`Back to ${to}`} onClick={goBack}>
          <ArrowLeft size={16} />
        </button>
      </Tip>
    )
  );
}

function Crumb({ shell: { back, showBoard } }: { shell: ShellModel }) {
  return (
    back && (
      <>
        <button type="button" className="crumb" onClick={() => showBoard(back.target)}>
          {back.name}
        </button>
        <ChevronRight size={14} className="crumb-sep" aria-hidden />
      </>
    )
  );
}

function RemotePage({ shell, taskId }: PageProps & { taskId: string }) {
  const remote = shell.state.remoteTasks.find((t) => t.id === taskId);
  if (remote) return <RemoteTaskPage task={remote} crumb={<Crumb shell={shell} />} back={<Back shell={shell} />} />;
  return (
    <div className="remote-task">
      <EmptyState>No longer shared</EmptyState>
    </div>
  );
}

/** A project being made: its page at once, its name over it, quiet until it's made. */
function PendingPage({ shell, view }: PageProps & { view: Extract<View, { kind: "making-project" }> }) {
  return (
    <div className="page-pending">
      <header className="bar page-title">
        <span className="bar-title">{shell.makingProjects.find((p) => p.key === view.key)?.name ?? ""}</span>
      </header>
      <div className="page-loading" role="status" aria-label="Making it">
        <LoaderCircle size={14} className="spin" />
      </div>
    </div>
  );
}

/**
 * A chat's page: its title bar; under it, the chat, the board panel at its right (docs/design.md, The board panel), then the
 * column beside them (ChatRow).
 */
function ChatPage(props: PageProps & ChatProps) {
  const { shell, actions } = props;
  const { state, thread, agentThread, taskRoot } = shell;
  const named = taskRoot ?? agentThread;
  useSeen(state, thread ?? null);
  useChangesFirst(shell);
  return (
    <OpenAttachment.Provider value={actions.openAttachment}>
      <header className="bar page-title">
        <Crumb shell={shell} />
        <NameIn id={named?.id ?? ""} className="bar-title" text={named?.title ?? "New task"} />
        {taskRoot && <TaskFacts state={state} task={taskRoot} />}
      </header>
      <ChatRow {...props} />
    </OpenAttachment.Provider>
  );
}

/**
 * The chat, the board panel, then the column beside them, one row (its widths: useRowWidths); the panels' buttons together in
 * its top right corner: in the column's bar while it's shown, else in the board panel's while that is, else in the chat's
 * header.
 */
function ChatRow({ shell, actions, suggestion, sideActions, kept, sideKept, tabsKept, chatPane, onChatPane }: PageProps & ChatProps) {
  const { thread, agentThread, sideShown, boardShown } = shell;
  const toggles = <PanelToggles board={shell.canBoard ? { shown: boardShown, onToggle: shell.toggleBoard } : null} side={{ shown: sideShown, onToggle: shell.toggleSide }} />;
  const split = useGroupRef();
  const row = useRef<HTMLDivElement>(null);
  const board = usePanelRef();
  // The panels the row's laid out for: as they change, it's laid out anew for them (the library's), then as they're kept.
  const [panels, setPanels] = useState("");
  useRowWidths(split, row, panels, shell);
  // Its first frame as it's kept, before the library's laid it out (a chat put back in it is scrolled where it was then): the
  // chat and the column sharing what the board panel's pixels leave (its default), as they grow into it.
  const share = shell.sideSize ?? SIDE_WIDTH;
  const first = useMemo(() => (sideShown ? { chat: 100 - share, side: share } : { chat: 100 }), [sideShown, share]);
  // Dragged: the column's width its tab's own (its share of the room the chat and it have), the board panel's the window's
  // (whole pixels).
  const dragged = (layout: Layout) => {
    if (layout.side !== undefined) shell.sizeSide((100 * layout.side) / (layout.side + (layout.chat ?? 0)));
    if (board.current && layout.board !== undefined) shell.sizeBoard(Math.round(board.current.getSize().inPixels));
  };
  return (
    <Group orientation="horizontal" className="main-split" groupRef={split} elementRef={row} defaultLayout={first} onLayoutChange={(layout) => setPanels(Object.keys(layout).join())} onLayoutChanged={(layout, { isUserInteraction }) => isUserInteraction && dragged(layout)}>
      {/* Menus and tooltips opened in the chat's pane stay in it while the browser's beside it (popupBoundaryOf). */}
      <Panel id="chat" minSize="360px" className="main-pane" elementRef={onChatPane}>
        <PopupBoundary.Provider value={popupBoundaryOf(shell, chatPane)}>
          <Group orientation="vertical" className="chat-split">
            <Panel id="conversation" minSize="160px" className="conversation">
              <header className="bar main-header">
                <Back shell={shell} />
                <TaskTabs shell={shell} actions={actions} />
                {!sideShown && !boardShown && toggles}
              </header>
              <ChatPlace box={(thread && kept.boxes.get(thread.id)) ?? null} />
              {!thread && agentThread && (
                <Suspense fallback={null}>
                  <AgentThreadView key={agentKey(agentThread)} thread={agentThread} onRun={actions.runCommand} onOpenFile={actions.openFile} onContinue={actions.continueChat} suggestion={suggestion} />
                </Suspense>
              )}
            </Panel>
          </Group>
        </PopupBoundary.Provider>
      </Panel>
      {boardShown && <BoardColumn shell={shell} panel={board} actions={actions} toggles={!sideShown && toggles} />}
      {sideShown && <SideColumn shell={shell} toggles={toggles} actions={sideActions} kept={sideKept} tabs={tabsKept} />}
    </Group>
  );
}

function SideColumn({ shell, toggles, actions, kept, tabs }: { shell: ShellModel; toggles: ReactNode; actions: SideActions; kept: ReturnType<typeof useKeptChats>; tabs: KeptTabs }) {
  const asking = useConfirming();
  const connecting = useConnectingGitHub();
  const { thread } = shell;
  // A side chat goes beside a chat with a worktree, once it's made (docs/design.md, A side chat).
  const canChat = !!thread && thread.worktreePath !== null && !thread.making;
  return (
    <>
      <Separator className="split-handle" />
      <Panel id="side" defaultSize={`${shell.sideSize ?? SIDE_WIDTH}%`} minSize="220px">
        <Suspense fallback={<div className="bar side-tabs">{toggles}</div>}>
          {/* The page is a native view drawn over the app: it hides while a dialog's open. */}
          <SidePanel
            panes={shell.panes}
            toggles={toggles}
            at={columnOf(shell, actions)}
            browserVisible={!shell.settingsOpen && !asking && !connecting}
            chats={shell.sideChats}
            canChat={canChat}
            chat={(id) => <ChatPlace box={kept.boxes.get(id) ?? null} focus={false} />}
            kept={(key) => <KeptPlace box={tabs.boxes.get(keptTabId(shell.sideKey, key)) ?? null} />}
          />
        </Suspense>
      </Panel>
    </>
  );
}

/** In a repository, a task's agents: a tab each (Agent 1, 2…), then its reviewers' (docs/design.md, A task). */
/** A task's tab's lines before its branch's are read: none, its slot kept from the first frame (TabItem). */
/** The header's chat (over a task with one of its agents shown, the task's own: its Swarm Manager), and the mode it shows. */
function headerOf({ thread, taskRoot, agentChats, agentThread, aiSettings }: ShellModel) {
  const shownAgent = agentChats?.find((a) => a.chat.id === thread?.id);
  const chat = shownAgent ? taskRoot : thread;
  // Another agent's chat is a chat, only.
  const foreign = !chat && !!agentThread;
  const mode: ChatMode = chat?.mode ?? (foreign ? "legacy" : (aiSettings?.mode ?? "legacy"));
  return { shownAgent, chat, foreign, mode };
}

/**
 * The chat's tab, Swarm Manager over a chat of the app's, for its mode (switched under its input box: ModeSwitch).
 * Over a task, its agents' tabs, + for another.
 */
function TaskTabs({ shell, actions }: Omit<PageProps, "suggestion">) {
  const { shownAgent, chat, foreign, mode } = headerOf(shell);
  // Each tab's branch's lines (its Changes tab's All), at its end.
  const statuses = useProjectStatus(shell.task?.projectId ?? null);
  const tab = mode === "spec" ? "spec" : "chat";
  /** Its own mode, shown at once, then saved; new chats keep starting in the app's (chat, unless it's changed there). */
  const show = (manager: Thread, picked: ChatMode) => {
    if (shownAgent) shell.pickThread(manager.id);
    if ((manager.mode ?? shell.aiSettings?.mode ?? "legacy") !== picked) editThread(manager.id, () => api.setThreadMode(manager.id, picked), (t) => ({ ...t, mode: picked }));
  };
  return (
    <MainTabs
      manager={!foreign}
      mode={tab}
      view={shownAgent ? agentTabValue(shownAgent.key) : tab}
      // A task's page (its agents' + there): its slot from the first frame, its worktree made or not yet.
      lines={shell.agentChats ? linesOf(shell.task ? statuses?.[shell.task.worktreePath] : undefined) : undefined}
      {...(chat && { read: () => readChangesOf(chat.projectId, chat.worktreePath) })}
      onChange={(picked) => chat && show(chat, picked === "spec" ? "spec" : "legacy")}
      {...(shell.taskRoot && { onClose: actions.closeManager })}
      {...(shell.agentChats && { agents: agentTabs(shell, actions, statuses), onAddAgent: shell.addAgent })}
    />
  );
}

function KeptThreads({ shell, actions, suggestion, kept }: PageProps & Pick<ChatProps, "kept">) {
  const { state, thread, aiSettings } = shell;
  // The same array while they're the same: its messages don't draw again for each change elsewhere.
  const requests = useMemo(() => {
    const mine = state.requests.filter((r) => r.threadId === thread?.id);
    return mine.length > 0 ? mine : noRequests;
  }, [state.requests, thread?.id]);
  // A backlog task starts as it's written to: its worktree first, then what was sent. One whose pull request merged goes on
  // on a new branch first (taskLife.ts).
  const sendTo = (chat: Thread, request: () => Promise<AppState>) =>
    updateState(async () => {
      if (chat.unassigned) await api.startThread(chat.id);
      if (pastMerge(state, chat)) await api.goOnPastMerge(chat.id);
      return request();
    });
  return (
    <KeptChats boxes={kept.boxes} kept={kept.kept}>
      {(id) => {
        const chat = state.threads.find((t) => t.id === id);
        const shown = chat?.id === thread?.id;
        return (
          chat && (
            <Suspense fallback={null}>
              <ThreadView
                thread={chat}
                mode={chat.mode ?? aiSettings?.mode ?? "legacy"}
                requests={shown ? requests : noRequests}
                work={state.work[chat.id] ?? noWork}
                onOpenWork={(id) => actions.openBesideChat(chat.id, (p) => openRunning(p, { kind: "work", chat: chat.id, id }))}
                onOpenRunning={() => actions.openBesideChat(chat.id, (p) => openRunning(p, null))}
                since={state.replyingSince[chat.id]}
                going={state.replying.includes(chat.id)}
                agentsAtWork={agentsAtWork(chat.id, state)}
                onAnswer={answer}
                onRun={chat.worktreePath !== null ? actions.runCommand : undefined}
                onOpenFile={actions.openFile}
                onSend={(text, files) => sendTo(chat, () => api.sendMessage(chat.id, text, files))}
                onSendSpec={(text, files) => sendTo(chat, () => api.sendSpec(chat.id, text, files))}
                onModelChange={(model) => editThread(chat.id, () => api.setThreadModel(chat.id, model), (t) => ({ ...t, model }))}
                onOpenSettings={actions.openApiKeys}
                onBack={shell.goBack}
                onModeChange={(mode) => editThread(chat.id, () => api.setThreadMode(chat.id, mode), (t) => ({ ...t, mode }))}
                suggestion={shown ? suggestion : undefined}
                restore={restoreOf(state, chat)}
              />
            </Suspense>
          )
        );
      }}
    </KeptChats>
  );
}

function Dialogs({ shell, actions }: PageProps) {
  const { state } = shell;
  const project = state.projects.find((p) => p.id === shell.projectSettingsFor);
  return (
    <>
      <SettingsModal open={shell.settingsOpen} onOpenChange={shell.setSettingsOpen} section={shell.settingsSection} onSectionChange={shell.setSettingsSection} state={state} actions={actions} />
      {shell.inviting && <InviteDialog cloud={state.cloud} onClose={() => shell.setInviting(false)} onNewTeam={actions.openNewTeam} />}
      {project && (
        <ProjectSettingsModal
          project={project}
          onClose={() => shell.setProjectSettingsFor(null)}
          onRename={(name) => renameProject(project.id, name)}
          onSetFolder={(path) => (project.remote ? setUpFolder(project.id) : setProjectFolder(project.id, path))}
        />
      )}
    </>
  );
}
