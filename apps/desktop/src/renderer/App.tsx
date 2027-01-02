import clsx from "clsx";
import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import { Panel, Separator, useDefaultLayout, useGroupRef, type Layout } from "react-resizable-panels";
import { NO_PROJECT, ownsSession, type AppState, type UserRequest, type WorkItem } from "../shared/types";
import { api } from "./api";
import { OpenAttachment } from "./attachmentFiles";
import { ImageViewer, useWindowDrops } from "./FileCards";
import { Find } from "./find/FindBar";
import { PanelToggles, useRowWidths } from "./rowLayout";
import { agentKey, agentTabValue, MainTabs } from "./ChatTabs";
import { agentTabs, closeOf, linesOf, ownTabDrag, ownTabLabel, renameOf, tabBarOf, tabState } from "./taskTabs";
import { useIncognito, useIncognitoLeft } from "./incognito";
import { KeptBots } from "./BotPage";
import { NewReviewOnboard } from "./ReviewOnboard";
import { boardState, Kanban, TaskFacts, type Scope } from "./Kanban";
import { chatIn, readAhead, useHeldKept } from "./chatMessages";
import { ChatPlace, KeptChats, ReadingChat, useKeptChats } from "./KeptChats";
import { AgentChats, NewChat } from "./NewChat";
import { PopupBoundary } from "./popups";
import { answer, changeSettings, goingOn, renameProject, setProjectFolder, setUpFolder, updateState, useAppState, useProjectStatus, useStatusFocus } from "./queries";
import { RemoteTaskPage } from "./RemoteTask";
import { OpeningRemote } from "./remoteReads";
import { ChatRequests } from "./ChatRequests";
import { ChatSearch } from "./ChatSearch";
import { revealMessage } from "./moved";
import { openProject } from "./openProjects";
// After RemoteTask, as the stylesheets go: the chat's before Settings'.
import { InviteDialog } from "./InviteDialog";
import { useLinkedPreviews } from "./LinkedPreviews";
import { canTrigger, scheduleEntries } from "./Triggers";
import { ProjectSettingsPage, SettingsModal } from "./SettingsModal";
import { SetUp } from "./SetUp";
import { useTeamsRead } from "./settings/ShareSettings";
import { useShareAsk } from "./ShareTeamDialog";
import { useShell, type Box, type ProjectTab, type Shell as ShellModel, type View } from "./shell";
import { useBotErrors } from "./useBotErrors";
import { useShellActions, type ShellActions, type SideActions } from "./shellActions";
import { columnOf, KeptSideChats, KeptSideTabs, keptTabId, shownSideChats, SIDE_WIDTH, useKeptTabs, type KeptTabs } from "./SideChats";
import { KeptPlace } from "./kept";
import { openRunning, openTurn, shownTabs } from "./sideTabs";
import { Sidebar } from "./Sidebar";
import { chatRepo } from "./target";
import { ChatTitle, Crumb } from "./ChatTitle";
import { EmptyState } from "./ui/EmptyState";
import { PageLoading } from "./ui/PageLoading";
import { Split } from "./ui/Split";
import "./panels.css";
import { pastMerge, useSeen, useShows } from "./seen";
import { DragLook } from "./sessionDrag";
import { restoreOf } from "./boardStatus";
import { focusSide } from "./sideFocus";
import { staysInColumn } from "./userAt";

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
  useBotErrors(shell, actions);
  const sidebarLayout = useDefaultLayout({ id: "sidebar", onlySaveAfterUserInteractions: true });
  const [chatPane, onChatPane] = useState<HTMLDivElement | null>(null);
  const { view } = shell;
  // A teammate's session has no selection in the sidebar, not even its project when collapsed.
  const teammate = view.kind === "remote" ? !state.remoteTasks.find((t) => t.id === view.taskId)?.own : shell.taskRoot && !ownsSession(shell.taskRoot, state.accountId);
  // A board in Just me (All projects', for its box's project): the whole window tinted, so it's plain the next task won't be shared.
  const incognito = useIncognito(shell.justMeFor ?? undefined);
  useIncognitoLeft(shell.justMeFor);
  const kept = useKeptChats(shell.chatInSight?.id, state.threads);
  const sideKept = useKeptChats(shownSideChats(shell), state.threads);
  useHeldKept([...kept.kept, ...sideKept.kept]);
  const tabsKept = useKeptTabs(shell);
  useShows([shell.chatInSight?.id ?? [], shownSideChats(shell)].flat(), shell.covered);
  useTeamsRead(state.cloud);
  // A team joined elsewhere: whether to share with it, asked here, in the app (not over getting started).
  useShareAsk(state.cloud);
  // Files dropped anywhere on the window go to the box they're for (Attachments).
  useWindowDrops();
  const page = { shell, actions };
  return (
    <OpeningRemote.Provider value={shell.openingRemote}>
      <Split orientation="horizontal" className={clsx("app", incognito && "incognito")} defaultLayout={sidebarLayout.defaultLayout} onLayoutChanged={sidebarLayout.onLayoutChanged}>
        <Panel id="sidebar" defaultSize="264px" minSize="200px" maxSize="480px" groupResizeBehavior="preserve-pixel-size">
          <Sidebar state={state} history={shell.history} projects={shell.listedProjects} shown={teammate ? null : shell.here} thread={shell.chatInSight ?? null} page={shell.thread?.id ?? null} current={shell.row} pending={shell.makingProjects} pendingShown={view.kind === "making-project" ? view.key : null} naming={shell.naming !== null} actions={actions} />
        </Panel>
        <Separator className="split-handle" />
        <Panel id="main" minSize="400px">
          <main className="main">
            <Page {...page} sideActions={sideActions} kept={kept} sideKept={sideKept} tabsKept={tabsKept} chatPane={chatPane} onChatPane={onChatPane} />
            <KeptBots shell={shell} crumb={<Crumb shell={shell} />} />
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
      </Split>
      <Dialogs {...page} />
      <ImageViewer />
      <DragLook />
    </OpeningRemote.Provider>
  );
}

function Page(props: PageProps & ChatProps) {
  const { shell, actions } = props;
  const { view, board, box } = shell;
  switch (view.kind) {
    case "new":
    case "all":
      return board && box && <BoardPage shell={shell} actions={actions} scope={board} box={box} />;
    case "remote":
      return <RemotePage view={view} {...props} />;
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

/** New sessions require setup when a project's folder is disconnected or hasn't been checked out yet. */
function BoardPage({ scope, box, shell, actions }: PageProps & { scope: Scope; box: Box }) {
  const state = useMemo(() => boardState(shell.state), [shell.state]);
  const setup = scope.kind === "project" && scope.project.needsSetup ? scope.project : null;
  const { view } = shell;
  return (
    <Kanban
      state={state}
      scope={scope}
      // A project's page's tabs (docs/design.md, A project's page): switched in place, not a page of their own to go back to.
      {...(view.kind === "new" && scope.kind === "project" && { tab: view.tab, onTab: (tab: ProjectTab) => shell.setView({ ...view, tab }) })}
      justMeFor={shell.justMeFor}
      actions={actions}
      suggestions={!setup && <AgentChats target={box.target} onContinue={actions.attachAgentChat} />}
      composer={setup ? <SetUp key={setup.id} project={setup} onSetUp={actions.setUpProject} /> : <NewChat shell={shell} box={box} actions={actions} />}
    />
  );
}

function RemotePage({ shell, actions, view }: PageProps & { view: Extract<View, { kind: "remote" }> }) {
  const remote = shell.state.remoteTasks.find((t) => t.id === view.taskId);
  const viewer = shell.state.cloud.me?.id;
  const project = shell.here?.kind === "project" ? shell.here.project : null;
  if (remote && viewer) return (
    <RemoteTaskPage
      key={remote.id}
      task={remote}
      viewer={viewer}
      shownId={view.chatId}
      setShownId={(chatId) => shell.setView({ ...view, chatId })}
      crumb={<Crumb shell={shell} />}
      setup={project?.needsSetup && <SetUp key={project.id} project={project} onSetUp={actions.setUpProject} inTask />}
    />
  );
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
      <PageLoading label="Making it" whole />
    </div>
  );
}

/**
 * A chat's page: its title bar, its project › its session's title (ChatTitle), the same on each of its tabs; under it, the chat,
 * then the column beside it (ChatRow).
 */
function ChatPage(props: PageProps & ChatProps) {
  const { shell, actions } = props;
  const { state, taskRoot } = shell;
  useSeen(shell.chatInSight ?? null);
  return (
    <OpenAttachment.Provider value={actions.openAttachment}>
      <header className="bar page-title">
        <ChatTitle shell={shell} />
        {taskRoot && <TaskFacts state={state} task={taskRoot} chat={shell.page ?? taskRoot} />}
      </header>
      <ChatRow {...props} />
      <StatusReads shell={shell} />
    </OpenAttachment.Provider>
  );
}

/**
 * The chat and the column beside it, one row (its widths: useRowWidths); the side panel's button in its top right corner: in
 * the column's bar while it's shown, else in the chat's header. No board beside a chat: tasks are the sidebar's and the
 * board page's (the user's call). The column full screen, the row's its alone, the chat put away as it was left.
 */
function ChatRow({ shell, actions, sideActions, kept, sideKept, tabsKept, chatPane, onChatPane }: PageProps & ChatProps) {
  const { thread, agentThread, sideShown, sideFull } = shell;
  // Read as its chat's shown, for what a new tab beside it says of them.
  useLinkedPreviews(thread?.id ?? null);
  // Made full screen, or come to so: what's in front in it is typed in.
  useEffect(() => {
    if (sideFull) focusSide();
  }, [sideFull, shell.sideKey]);
  const toggles = <PanelToggles side={{ shown: sideShown, onToggle: shell.toggleSide }} full={{ shown: sideFull, onToggle: () => shell.fillSide(!sideFull) }} />;
  const split = useGroupRef();
  // The panels the row's laid out for: as they change, it's laid out anew for them (the library's), then as they're kept.
  const [panels, setPanels] = useState("");
  useRowWidths(split, panels, shell);
  // Its first frame as it's kept, before the library's laid it out (a chat put back in it is scrolled where it was then): the
  // chat and the column sharing the row, as they grow into it.
  const share = shell.sideSize ?? SIDE_WIDTH;
  // Full screen too, though the chat isn't in it: as it comes back, its first frame is by what the library was last given, and
  // with no width there it'd be a sliver, where it was scrolled lost.
  const first = useMemo(() => (sideShown ? { chat: 100 - share, side: share } : { chat: 100 }), [sideShown, share]);
  // With the column in it, another row to the library (its id), so the column's its own width from the start. Joining a row the
  // library had, it'd be a sliver till the next render (1 to the chat's 100), and what's in it is measured before then: a file
  // opened with the column had its lines numbered for a narrower editor, each number rows below its line, and they stayed so.
  const row = `row-${[!sideFull && "chat", sideShown && "side"].filter(Boolean).join("-and-")}`;
  // Dragged: the column's width its tab's own (its share of the room the chat and it have).
  const dragged = (layout: Layout) => {
    if (layout.side !== undefined) shell.sizeSide((100 * layout.side) / (layout.side + (layout.chat ?? 0)));
  };
  return (
    <Split id={row} orientation="horizontal" className="main-split" groupRef={split} defaultLayout={first} onLayoutChange={(layout) => setPanels(Object.keys(layout).join())} onLayoutChanged={(layout, { isUserInteraction }) => isUserInteraction && dragged(layout)}>
      {/* Menus and tooltips opened in the chat's pane stay in it while the browser's beside it (popupBoundaryOf). */}
      {!sideFull && <Panel id="chat" minSize="360px" className="main-pane" elementRef={onChatPane}>
        <PopupBoundary.Provider value={popupBoundaryOf(shell, chatPane)}>
          <Split orientation="vertical" className="chat-split">
            <Panel id="conversation" minSize="160px" className="conversation">
              <header className="bar main-header">
                <TaskTabs shell={shell} actions={actions} />
                {!sideShown && toggles}
              </header>
              {/* ⌘F here: the chat's own find, each tab's (docs/design.md, Find). */}
              <Find id={`chat:${thread?.id ?? (agentThread ? agentKey(agentThread) : "")}`} region="main" />
              <ChatPlace chats={kept} id={thread?.id} />
              {!thread && agentThread && (
                <Suspense fallback={null}>
                  <AgentThreadView key={agentKey(agentThread)} thread={agentThread} onRun={actions.runCommand} onOpenFile={actions.openFile} onContinue={actions.continueChat} />
                </Suspense>
              )}
            </Panel>
          </Split>
        </PopupBoundary.Provider>
      </Panel>}
      {sideShown && <SideColumn shell={shell} toggles={toggles} actions={sideActions} kept={sideKept} tabs={tabsKept} />}
    </Split>
  );
}

function SideColumn({ shell, toggles, actions, kept, tabs }: { shell: ShellModel; toggles: ReactNode; actions: SideActions; kept: ReturnType<typeof useKeptChats>; tabs: KeptTabs }) {
  const { thread } = shell;
  // A side chat goes beside a chat with a worktree, once it's made (docs/design.md, A side chat).
  const canChat = !!thread && thread.worktreePath !== null && !thread.making;
  return (
    <>
      {!shell.sideFull && <Separator className="split-handle" />}
      <Panel id="side" defaultSize={`${shell.sideSize ?? SIDE_WIDTH}%`} minSize="260px">
        <Suspense fallback={<div className="bar side-tabs">{toggles}</div>}>
          <SidePanel
            panes={shell.panes}
            toggles={toggles}
            at={columnOf(shell, actions)}
            chats={shell.sideChats}
            coming={!!thread?.making && shell.state.projects.some((p) => p.id === thread.projectId && !!p.path)}
            canChat={canChat}
            chat={(id) => <ChatPlace chats={kept} id={id} focus={false} />}
            kept={(key) => <KeptPlace box={tabs.boxes.get(keptTabId(shell.sideKey, key)) ?? null} />}
          />
        </Suspense>
      </Panel>
    </>
  );
}

/** Read the bar's own chat's worktree and all of its tabs' worktrees afresh. */
function useTaskStatusFocus({ task, page, agentChats }: PageProps["shell"]) {
  useStatusFocus(task?.projectId ?? null, [page?.worktreePath ?? null, ...(agentChats ?? []).map((a) => a.chat.worktreePath)]);
}

/**
 * Its worktrees' statuses, read while its page is shown, its tabs on it or not (its column full screen): its row's lines in the
 * sidebar are theirs. On its own, so a read draws nothing of the page again.
 */
function StatusReads({ shell }: Pick<PageProps, "shell">) {
  useProjectStatus(shell.task?.projectId ?? null);
  useTaskStatusFocus(shell);
  return null;
}

/** Selecting the bar's own tab returns to its own chat (`page`: its session's own). */
function TaskTabs({ shell, actions }: PageProps) {
  const { thread, page: chat, agentChats } = shell;
  const shownAgent = agentChats?.find((a) => a.chat.id === thread?.id);
  const pickMain = () => { if (chat && shownAgent) shell.openTab(chat.id); };
  const statuses = useProjectStatus(shell.task?.projectId ?? null);
  return (
    <MainTabs
      label={ownTabLabel(shell)}
      state={tabState(shell, chat)}
      view={shownAgent ? agentTabValue(shownAgent.key) : "chat"}
      // A task's page (its agents' + there): its slot from the first frame, its worktree made or not yet.
      lines={shell.agentChats ? linesOf(statuses, shell.task && chat?.worktreePath) : undefined}
      {...(chat && {
        read: () => readAhead(chat.id),
        onClose: closeOf(shell, chat, actions),
        onRename: renameOf(shell, chat),
      })}
      onChange={pickMain}
      {...(shell.agentChats && { agents: agentTabs(shell, actions, statuses), onAddAgent: shell.addAgent, into: tabBarOf(shell), drag: ownTabDrag(shell) })}
    />
  );
}

function KeptThreads({ shell, actions, kept }: PageProps & Pick<ChatProps, "kept">) {
  const { state, thread } = shell;
  // The same array while they're the same: its messages don't draw again for each change elsewhere.
  const requests = useMemo(() => {
    const mine = state.requests.filter((r) => r.threadId === thread?.id);
    return mine.length > 0 ? mine : noRequests;
  }, [state.requests, thread?.id]);
  // Its task's bots reviewing, as its column's Background tab lists them (under Running, with the others).
  const runningBots = shell.reviewRuns.filter((r) => r.review.state === "running").length;
  const incoming = state.teammateRequests.filter((r) => r.chatId === thread?.id);
  const shared = shell.taskRoot?.visibility === "shared" && !!state.cloud.me;
  return (
    <KeptChats {...kept}>
      {(id) => {
        // Whole, its messages the page holds while it's kept (chatMessages.ts): read before it's shown (shell.ts useReadFirst).
        const chat = chatIn(state, id);
        const shown = id === thread?.id;
        if (!chat) return shown && <ReadingChat />;
        return (
          <Suspense fallback={null}>
            <ThreadView
              thread={chat}
              requests={shown ? requests : noRequests}
              pendingMessages={shown && (shared || incoming.length > 0) && <ChatRequests chat={chat} requests={incoming} shell={shell} />}
              work={state.work[chat.id] ?? noWork}
              runningBots={chat.id === shell.taskRoot?.id ? runningBots : 0}
              onOpenWork={(id) => actions.openBesideChat(chat.id, (p) => openRunning(p, { kind: "work", chat: chat.id, id }))}
              onOpenRunning={() => actions.openBesideChat(chat.id, (p) => openRunning(p, null))}
              going={state.replying.includes(chat.id)} stopping={state.stopping.includes(chat.id)} steering={state.steering.includes(chat.id)}
              // Drawn anew as its column's full screen no more, the user typing there: theirs still.
              autoFocus={!staysInColumn()}
              onAnswer={answer}
              onRun={chat.worktreePath !== null ? actions.runCommand : undefined}
              onOpenFile={actions.openFile}
              onOpenEdits={(to, file) => actions.openBesideChat(chat.id, (p) => openTurn(p, to, file))}
              onSend={(text, files, id) => updateState(() => api.sendMessage(chat.id, text, files, { id, pastMerge: pastMerge(state, chat) }))}
              onSteer={(text, files, id, { sending, ...how } = {}) => updateState(() => api.sendSteer(chat.id, text, files, { id, ...how, pastMerge: pastMerge(state, chat) }), sending && goingOn(chat.id))}
              onSettingsChange={(change) => changeSettings(chat.id, change)}
              onOpenSettings={actions.openApiKeys}
              restore={restoreOf(state, chat)}
              repo={chatRepo(state.projects, chat)}
              // Its triggers, added and changed in its + (the user's call, Dec 27).
              adds={canTrigger(chat, state.accountId) && !chat.making ? scheduleEntries(chat, { icons: true }) : undefined}
            />
          </Suspense>
        );
      }}
    </KeptChats>
  );
}

function Dialogs({ shell, shell: { state }, actions }: PageProps) {
  const project = state.projects.find((p) => p.id === shell.projectSettingsFor);
  return (
    <>
      <SettingsModal open={shell.settingsOpen} onOpenChange={shell.setSettingsOpen} section={shell.settingsSection} onSectionChange={shell.setSettingsSection} state={state} actions={actions} />
      {shell.newReviewFor !== null && <NewReviewOnboard projectId={shell.newReviewFor} shell={shell} />}
      {shell.inviting && <InviteDialog cloud={state.cloud} onClose={() => shell.setInviting(false)} onNewTeam={actions.openNewTeam} />}
      {shell.searching && (
        <ChatSearch
          state={state}
          onClose={() => shell.setSearching(false)}
          // Its chat, opened as its board's row opens it (its project opened out in the sidebar, Back to the board), at the
          // message found: shut first, so the chat's what has the focus.
          onOpen={(hit) => {
            shell.setSearching(false);
            const projectId = state.threads.find((t) => t.id === hit.threadId)?.projectId;
            if (projectId) openProject(projectId);
            actions.openChat(hit.threadId, () => actions.leaveFull(hit.threadId));
            revealMessage(hit.messageId);
          }}
        />
      )}
      {project && (
        <ProjectSettingsPage
          key={project.id}
          cloud={state.cloud}
          project={project}
          onClose={() => shell.setProjectSettingsFor(null)}
          onRename={(name) => renameProject(project.id, name)}
          onSetFolder={(path) => (project.remote ? setUpFolder(project.id, path ?? undefined) : setProjectFolder(project.id, path))}
          onDelete={project.id === NO_PROJECT ? undefined : () => actions.deleteProject(state.cloud.currentTeam, project)}
        />
      )}
    </>
  );
}
