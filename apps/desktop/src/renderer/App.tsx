import clsx from "clsx";
import { ArrowLeft, ChevronRight, LoaderCircle, PanelRight } from "lucide-react";
import { Suspense, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import { Group, Panel, Separator, useDefaultLayout, useGroupRef } from "react-resizable-panels";
import { taskStatus } from "../shared/kanban";
import { isSideChat, type AppState, type ChatMode, type Thread, type UserRequest, type WorktreeStatus } from "../shared/types";
import { api, platform } from "./api";
import { OpenAttachment } from "./attachmentFiles";
import { BotPage } from "./BotPage";
import { agentKey, agentTabValue, MainTabs, PAST_REVIEWS, type AgentTab } from "./ChatTabs";
import { useConfirming } from "./ConfirmDialog";
import { useConnectingGitHub } from "./ConnectGitHub";
import { useIncognito } from "./incognito";
import { Kanban, TaskFacts, type Scope } from "./Kanban";
import { ChatPlace, KeptChats, useKeptChats } from "./KeptChats";
import { NewChat } from "./NewChat";
import { PastReviews } from "./PastReviews";
import { PopupBoundary } from "./popups";
import { PrButton, type PrPlace, type PrTab } from "./prAction";
import { answer, editThread, queryClient, renameProject, setProjectFolder, setUpFolder, updateState, useAppState, useProjectStatus } from "./queries";
import { RemoteTaskPage } from "./RemoteTask";
// After RemoteTask, as the stylesheets go: the chat's before Settings'.
import { InviteDialog } from "./InviteDialog";
import { SettingsModal } from "./SettingsModal";
import { ProjectSettingsModal } from "./settings/ProjectSettings";
import { SetUp } from "./SetUp";
import { useTeamsRead } from "./settings/ShareSettings";
import { tabNames, useShell, type AgentChat, type Box, type Shell as ShellModel, type View } from "./shell";
import { useShellActions, type ShellActions, type SideActions } from "./shellActions";
import { KeptSideChats, shownSideChat, SIDE_WIDTH, useSideWidth } from "./SideChats";
import { Sidebar } from "./Sidebar";
import { Tip } from "./Tip";
import { EmptyState } from "./ui/EmptyState";
import { Keys } from "./ui/Keys";
import { NameIn } from "./ui/NameIn";
import "./panels.css";
import { pastMerge, useSeen } from "./seen";
import { restoreOf } from "./boardStatus";
import { openSide } from "./sideTabs";
import { diffQuery } from "./DiffView";

// Loaded once the window's first idle, so they draw at once from then on (`lazy` alone waits on the import even once it's
// loaded, its fallback up for 300ms).
const ThreadView = lazyWithPreload(() => import("./ThreadView").then((m) => ({ default: m.ThreadView })));
const AgentThreadView = lazyWithPreload(() => import("./AgentThreadView").then((m) => ({ default: m.AgentThreadView })));
const SidePanel = lazyWithPreload(() => import("./Panes").then((m) => ({ default: m.SidePanel })));
requestIdleCallback(() => {
  for (const view of [ThreadView, AgentThreadView, SidePanel]) void view.preload();
});

const noRequests: UserRequest[] = [];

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
  chatPane: HTMLDivElement | null;
  onChatPane: (pane: HTMLDivElement | null) => void;
}

/**
 * Menus and tooltips opened in the chat's pane stay in it while the browser's beside it (a view drawn over the page, which
 * would hide them); else they go where there's room, a menu's submenu beside it as it's read, to its right.
 */
const popupBoundaryOf = ({ sideShown, panes }: ShellModel, chatPane: HTMLDivElement | null) => (sideShown && panes.side.find((t) => t.key === panes.shown)?.kind === "browser" ? chatPane : null);

function Shell({ state }: { state: AppState }) {
  const shell = useShell(state);
  const { actions, sideActions } = useShellActions(shell);
  const sidebarLayout = useDefaultLayout({ id: "sidebar", onlySaveAfterUserInteractions: true });
  const [chatPane, onChatPane] = useState<HTMLDivElement | null>(null);
  const { view } = shell;
  // A board in Just me (All projects', for its box's project): the whole window tinted, so it's plain the next task won't be shared.
  const incognito = useIncognito(shell.justMeFor ?? undefined);
  const kept = useKeptChats(shell.thread?.id, state.threads);
  const sideKept = useKeptChats(shownSideChat(shell), state.threads);
  useTeamsRead(state.cloud);
  // Nothing floats over the input box any more: a task's pull request's next step is its header's (PrButton).
  const page = { shell, actions, suggestion: null };
  return (
    <>
      <Group orientation="horizontal" className={clsx("app", incognito && "incognito")} defaultLayout={sidebarLayout.defaultLayout} onLayoutChanged={sidebarLayout.onLayoutChanged}>
        <Panel id="sidebar" defaultSize="264px" minSize="200px" maxSize="480px" groupResizeBehavior="preserve-pixel-size">
          <Sidebar state={state} shown={shell.here} pending={shell.makingProjects} pendingShown={view.kind === "making-project" ? view.key : null} naming={shell.naming} actions={actions} />
        </Panel>
        <Separator className="split-handle" />
        <Panel id="main" minSize="400px">
          <main className="main">
            <Page {...page} sideActions={sideActions} kept={kept} sideKept={sideKept} chatPane={chatPane} onChatPane={onChatPane} />
            {/* The chats kept drawn, out of the page but the shown one's, which ChatPlace puts in it; after it, so its box is in it first. */}
            <OpenAttachment.Provider value={actions.openAttachment}>
              <PopupBoundary.Provider value={popupBoundaryOf(shell, chatPane)}>
                <KeptThreads {...page} kept={kept} />
              </PopupBoundary.Provider>
            </OpenAttachment.Provider>
            <KeptSideChats shell={shell} actions={actions} kept={sideKept} />
          </main>
        </Panel>
      </Group>
      <Dialogs {...page} />
    </>
  );
}

/** The board's state: no side chats, which are no task's rows (docs/design.md, A side chat). */
const boardState = (state: AppState): AppState => (state.threads.some(isSideChat) ? { ...state, threads: state.threads.filter((t) => !isSideChat(t)) } : state);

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
    case "bot":
      return <BotPage shell={shell} view={view} crumb={<Crumb shell={shell} />} back={<Back shell={shell} />} />;
    case "making-project":
      return <PendingPage view={view} {...props} />;
    case "thread":
    case "agent":
      return <ChatPage {...props} />;
  }
}

/** A board's box; a team's project not on this computer has Set up in its place. */
function BoardBox({ scope, box, shell, actions, suggestion }: PageProps & ChatProps & { scope: Scope; box: Box }) {
  if (scope.kind === "project" && scope.project.remote) {
    const { id } = scope.project;
    return <SetUp onSetUp={(how) => actions.setUpProject(id, how)} />;
  }
  return <NewChat key={box.send?.id} shell={shell} box={box} actions={actions} suggestion={suggestion} />;
}

/** The task's next step, over the input box, in its branches too: not over a box that will make a worktree. */
/** The shown task, for its pull request's next step: its place, and whether its chats (its agents' too) are all done, none waiting on you. */
function prPlaceOf({ atPlace, task, state }: ShellModel): PrPlace | null {
  if (!atPlace || !task) return null;
  const paths = [task.worktreePath, ...task.branches.map((b) => b.path)];
  const chats = state.threads.filter((t) => t.worktreePath !== null && paths.includes(t.worktreePath) && !t.archivedAt);
  // Its agents done, as its row on the board says: neither at work nor waiting on you.
  const status = taskStatus(chats, { replying: new Set(state.replying), requests: state.requests, subagents: state.subagents });
  return { projectId: task.projectId, task: task.worktreePath, branches: task.branches, done: status !== "working" && status !== "needs_you" };
}

/**
 * The tab shown, for its Create PR (PrButton): the Swarm Manager's (the task's worktree, its changes and every agent's
 * branch's), or an agent's (its own worktree, its name as its tab says it); none for a reviewer's, or an agent with no
 * worktree.
 */
function prTabOf(shell: ShellModel, place: PrPlace | null): PrTab | null {
  if (!place) return null;
  const { shownAgent } = headerOf(shell);
  if (!shownAgent) return { key: place.task, worktree: place.task, paths: [place.task, ...place.branches.map((b) => b.path)], agent: null, idle: place.done };
  const worktree = shownAgent.branch?.path ?? shownAgent.chat.worktreePath;
  if (shownAgent.chat.role === "reviewer" || !worktree) return null;
  const { id } = shownAgent.chat;
  const agents = (shell.agentChats ?? []).filter((a) => a.chat.role !== "reviewer");
  const idle = !shell.state.replying.includes(id) && !shell.state.requests.some((r) => r.threadId === id);
  return { key: id, worktree, paths: [worktree], agent: `Agent ${agents.indexOf(shownAgent) + 1}`, idle };
}

/**
 * A task's chat with changes (its branch's lines since it left its base, as its tab counts them) opens with them beside it,
 * its Changes tab shown, the first time it's shown; the column's as it's left from then on.
 */
function useChangesFirst(shell: ShellModel) {
  const statuses = useProjectStatus(shell.task?.projectId ?? null);
  const total = shell.cwd ? statuses?.[shell.cwd]?.total : undefined;
  const changed = !!total && total.added + total.removed > 0;
  // The shown tab's own column (an agent's, on its tab), never another's.
  const fresh = !!shell.thread && !(shell.sideKey in shell.sides);
  const { openBeside, cwd } = shell;
  // Before it's drawn: the tab shows with its column from its first frame, never a frame without it in between; its
  // changes read at once (the column's row for their totals kept meanwhile).
  useLayoutEffect(() => {
    if (!changed || !fresh) return;
    if (cwd) void queryClient.prefetchQuery(diffQuery(cwd, "all"));
    openBeside((panes) => openSide(panes, "changes"));
  }, [changed, fresh, openBeside, cwd]);
}

/** The tab shown's Create PR, over a task in a repository (PrButton). */
function TaskPrButton({ shell, actions }: { shell: ShellModel; actions: ShellActions }) {
  const place = prPlaceOf(shell);
  const tab = prTabOf(shell, place);
  return place && tab && <PrButton key={tab.key} projectId={place.projectId} tab={tab} actions={actions} />;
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

/** Kept in the window's top right corner: in the chat's header while the column's hidden, else in the column's. */
function Toggles({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <div className="panel-toggles">
      <Tip label={<>Side panel<Keys keys={platform === "darwin" ? "⌥⌘B" : "Ctrl+Alt+B"} className="tip-keys" /></>} side="bottom">
        <button type="button" className={clsx("icon-button", shown && "on")} aria-label="Side panel" aria-pressed={shown} onClick={onToggle}>
          <PanelRight size={16} />
        </button>
      </Tip>
    </div>
  );
}

function ChatPage({ shell, actions, suggestion, sideActions, kept, sideKept, chatPane, onChatPane }: PageProps & ChatProps) {
  const { state, thread, agentThread, taskRoot, sideShown } = shell;
  const toggles = <Toggles shown={sideShown} onToggle={shell.toggleSide} />;
  const named = taskRoot ?? agentThread;
  // The column's width, its tab's own (docs/design.md, The side column).
  const split = useGroupRef();
  useSideWidth(split, shell);
  useSeen(state, thread ?? null);
  useChangesFirst(shell);
  return (
    <OpenAttachment.Provider value={actions.openAttachment}>
      <header className="bar page-title">
        <Crumb shell={shell} />
        <NameIn id={named?.id ?? ""} className="bar-title" text={named?.title ?? "New task"} />
        {taskRoot && <TaskFacts state={state} task={taskRoot} />}
      </header>
      <Group orientation="horizontal" className="main-split" groupRef={split} onLayoutChanged={(layout, { isUserInteraction }) => isUserInteraction && layout.side !== undefined && shell.sizeSide(layout.side)}>
        {/* Menus and tooltips opened in the chat's pane stay in it while the browser's beside it (popupBoundaryOf). */}
        <Panel id="chat" minSize="360px" className="main-pane" elementRef={onChatPane}>
          <PopupBoundary.Provider value={popupBoundaryOf(shell, chatPane)}>
            <Group orientation="vertical" className="chat-split">
              <Panel id="conversation" minSize="160px" className="conversation">
                <header className="bar main-header">
                  <Back shell={shell} />
                  <TaskTabs shell={shell} actions={actions} />
                  {/* The tab shown's Create PR, at the bar's right, by the side panel's toggle. */}
                  <TaskPrButton shell={shell} actions={actions} />
                  {!sideShown && toggles}
                </header>
                {shell.reviewsShown ? <PastReviews runs={shell.reviewRuns} shown={shell.reviewsShown.run} onShow={shell.openReviews} /> : <ChatPlace box={(thread && kept.boxes.get(thread.id)) ?? null} />}
                {!thread && agentThread && (
                  <Suspense fallback={null}>
                    <AgentThreadView key={agentKey(agentThread)} thread={agentThread} onRun={actions.runCommand} onOpenFile={actions.openFile} onContinue={actions.continueChat} suggestion={suggestion} />
                  </Suspense>
                )}
              </Panel>
            </Group>
          </PopupBoundary.Provider>
        </Panel>
        {sideShown && <SideColumn shell={shell} toggles={toggles} actions={sideActions} kept={sideKept} />}
      </Group>
    </OpenAttachment.Provider>
  );
}

function SideColumn({ shell, toggles, actions, kept }: { shell: ShellModel; toggles: ReactNode; actions: SideActions; kept: ReturnType<typeof useKeptChats> }) {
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
            cwd={shell.cwd}
            projectId={shell.at?.projectId ?? null}
            browserVisible={!shell.settingsOpen && !asking && !connecting}
            actions={actions}
            chats={shell.sideChats}
            canChat={canChat}
            chat={(id) => <ChatPlace box={kept.boxes.get(id) ?? null} focus={false} />}
          />
        </Suspense>
      </Panel>
    </>
  );
}

/** In a repository, a task's agents: a tab each (Agent 1, 2…), then its reviewers' (docs/design.md, A task). */
/** A task's tab's lines before its branch's are read: none, its slot kept from the first frame (TabItem). */
const NO_LINES = { added: 0, removed: 0 };

function agentTabs(shell: ShellModel, actions: ShellActions, statuses: Record<string, WorktreeStatus> | undefined): AgentTab[] {
  const { agentChats, task, openThread } = shell;
  const toTab = ({ key, branch, chat }: AgentChat, label: string): AgentTab => ({
    key,
    label,
    lines: statuses?.[branch?.path ?? chat.worktreePath ?? ""]?.total ?? NO_LINES,
    onPick: () => openThread(chat.id),
    // A branch's agent goes with its branch, one working here with its chat: asking first, either way.
    onClose: () => (branch && task ? actions.removeAgent(task.projectId, branch.path, label) : actions.remove(chat.id, label)),
    reviewer: chat.role === "reviewer" ? { cloud: !!chat.cloudBot, review: chat.review } : undefined,
  });
  const reviewing = (a: AgentChat) => a.chat.role === "reviewer";
  const all = agentChats ?? [];
  // Named as links to them are too (tabNameOf): Agent 1, 2…, then Reviewer 1, 2…
  const names = tabNames(all);
  return [...all.filter((a) => !reviewing(a)), ...all.filter(reviewing)].map((a) => toTab(a, names.get(a.chat.id) ?? ""));
}

/** The header's chat (over a task with one of its agents shown, the task's own: its Swarm Manager), and the mode it shows. */
function headerOf({ thread, taskRoot, agentChats, agentThread, aiSettings }: ShellModel) {
  const shownAgent = agentChats?.find((a) => a.chat.id === thread?.id);
  const chat = shownAgent ? taskRoot : thread;
  // Another agent's chat is a chat, only.
  const foreign = !chat && !!agentThread;
  const mode: ChatMode = chat?.mode ?? (foreign ? "legacy" : (aiSettings?.mode ?? "legacy"));
  return { shownAgent, chat, foreign, mode };
}

/** The tab shown: Past Reviews, an agent's, or the chat's (`tab`, for its mode). */
function shownTabOf({ reviewsShown }: ShellModel, shownAgent: AgentChat | undefined, tab: string): string {
  if (reviewsShown) return PAST_REVIEWS;
  return shownAgent ? agentTabValue(shownAgent.key) : tab;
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
    if (shownAgent || shell.reviewsShown) shell.openThread(manager.id);
    if ((manager.mode ?? shell.aiSettings?.mode ?? "legacy") !== picked) editThread(manager.id, () => api.setThreadMode(manager.id, picked), (t) => ({ ...t, mode: picked }));
  };
  return (
    <MainTabs
      manager={!foreign}
      mode={tab}
      view={shownTabOf(shell, shownAgent, tab)}
      // A task's page (its agents' + there): its slot from the first frame, its worktree made or not yet.
      lines={shell.agentChats ? ((shell.task && statuses?.[shell.task.worktreePath]?.total) ?? NO_LINES) : undefined}
      onChange={(picked) => chat && show(chat, picked === "spec" ? "spec" : "legacy")}
      {...(shell.agentChats && { agents: agentTabs(shell, actions, statuses), onAddAgent: shell.addAgent })}
      {...(shell.reviewRuns.length > 0 && { onPastReviews: () => shell.openReviews(null) })}
    />
  );
}

function KeptThreads({ shell, actions, suggestion, kept }: PageProps & Pick<ChatProps, "kept">) {
  const { state, thread, task, aiSettings } = shell;
  // The same array while they're the same: its messages don't draw again for each change elsewhere.
  const requests = useMemo(() => {
    const mine = state.requests.filter((r) => r.threadId === thread?.id);
    return mine.length > 0 ? mine : noRequests;
  }, [state.requests, thread?.id]);
  // A side chat on a branch is no agent of the task's (docs/design.md, A side chat).
  const onBranches = state.threads.filter((t) => state.replying.includes(t.id) && !isSideChat(t) && task?.branches.some((b) => b.path === t.worktreePath)).length;
  const agentsRunning = thread ? (state.subagents[thread.id] ?? 0) + (thread.worktreePath === task?.worktreePath ? onBranches : 0) : 0;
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
                agentsRunning={shown ? agentsRunning : 0}
                since={state.replyingSince[chat.id]}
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
