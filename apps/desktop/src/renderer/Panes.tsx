import { Layers, MessageSquare, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { flushSync } from "react-dom";
import type { Pane, ReviewRun } from "../shared/types";
import { api } from "./api";
import { isAttachment } from "./attachmentFiles";
import { BrowserView } from "./BrowserView";
import { CiView, ciQuery } from "./CiView";
import { commitsQuery, diffQuery, DiffView } from "./DiffView";
import { FilesView, filesQuery } from "./FilesView";
import { PullRequestView } from "./PullRequestView";
import { openWhenRead, queryClient, useProjectStatus } from "./queries";
import { RunningTab } from "./RunningTab";
import type { SideActions } from "./shellActions";
import { DropZone, NAMES, SideDrag, SideTabs, useDragging, type Kind } from "./SideTabBar";
import { chooseRunning, chooseSide, choosePullRequest, closeFile, openFile, openRunning, openSide, showFile, type Panes, type Place, type SideTab } from "./sideTabs";
import { TerminalView } from "./TerminalView";
import { LineCounts } from "./LineCounts";

/** Each kind of tab's name and icon (SideTabBar's), its name in usage data, and what it reads before it's drawn, so it's drawn whole. */
const KINDS: Record<Kind, { label: string; icon: LucideIcon; pane: Pane; read?: (cwd: string) => Promise<unknown> }> = {
  changes: { ...NAMES.changes, pane: "changes", read: (cwd) => Promise.all([queryClient.ensureQueryData(diffQuery(cwd, "all")), queryClient.ensureQueryData(commitsQuery(cwd))]) },
  files: { ...NAMES.files, pane: "files", read: (cwd) => queryClient.ensureQueryData(filesQuery(cwd)) },
  browser: { ...NAMES.browser, pane: "browser" },
  pr: { ...NAMES.pr, pane: "pull_request" },
  ci: { ...NAMES.ci, pane: "ci", read: (cwd) => queryClient.ensureQueryData(ciQuery(cwd)) },
  terminal: { ...NAMES.terminal, pane: "terminal" },
};

/** The New tab's choices for working by hand, in pairs under its chat's: with no folder, Browser and PR alone. */
const NEW_TAB_GROUPS: Kind[][] = [["changes", "files"], ["terminal", "browser"], ["pr", "ci"]];

interface SidePanelProps {
  panes: Panes;
  /** The shown chat's folder: the changes, CI and terminal are its. */
  cwd: string | null;
  projectId: string | null;
  /** False while a dialog covers the app: the browser's page is drawn over it. */
  browserVisible: boolean;
  actions: SideActions;
  /** The header's buttons, at the right of the column's tabs. */
  toggles: ReactNode;
  /** Its chat, whose Running tab it has (its background agents and commands, and its side chats'); and its task's reviews, if it's the task's own chat. */
  owner: string | null;
  runs: readonly ReviewRun[];
  /** Its side chats, oldest first (Side Chat 1, Side Chat 2…); and whether there can be another (beside a chat with a worktree). */
  chats: readonly string[];
  canChat: boolean;
  /** Its chat's worktree being made: what needs it is offered all the same (so a new tab's choices never change once shown), done once it's there. */
  coming: boolean;
  /** Where a side chat goes, in front: it's drawn and kept elsewhere (SideChats.tsx). */
  chat: (id: string) => ReactNode;
}

/**
 * Beside the chat: tabs of its changes, the terminal, the browser, pull requests, CI, files, side chats and
 * Running; split (a tab dragged to its bottom: SideTabBar), two halves one over the other, each its own tabs, the line between
 * them dragged to size them; one half's last tab dragged to the other, it's one again.
 */
export function SidePanel({ panes, toggles, chats, ...props }: SidePanelProps) {
  return (
    <section className="pane side" aria-label="Side panel" data-pane="side">
      <SideDrag panes={panes} chats={chats} actions={props.actions}>
        <Group orientation="vertical" className="side-split">
          <Panel id="side-top" minSize="120px" className="side-half">
            <SideHalf place="top" panes={panes} chats={chats} toggles={toggles} {...props} />
          </Panel>
          {panes.low && <Separator className="split-handle-row" />}
          {panes.low && (
            <Panel id="side-low" minSize="120px" className="side-half">
              <SideHalf place="low" panes={panes} chats={chats} {...props} />
            </Panel>
          )}
        </Group>
      </SideDrag>
    </section>
  );
}

/** A half: its tabs, then its tab shown; where a dragged tab goes into it (not split: the column's bottom half, splitting it). */
function SideHalf({ place, panes, chats, toggles, ...props }: Omit<SidePanelProps, "toggles"> & { place: Place; toggles?: ReactNode }) {
  const half = place === "low" && panes.low ? panes.low : panes;
  const tab = half.side.find((t) => t.key === half.shown);
  return (
    <>
      <SideTabs panes={panes} place={place} chats={chats} actions={props.actions} toggles={toggles} />
      <div className="side-body" data-place={place}>
        {tab && <SideBody tab={tab} {...props} />}
        {panes.low ? <DropZone place={place} /> : <DropZone place="low" below />}
      </div>
    </>
  );
}

function SideBody({ tab, cwd, projectId, browserVisible, actions, owner, runs, canChat, coming, chat }: Omit<SidePanelProps, "panes" | "toggles" | "chats"> & { tab: SideTab }): ReactNode {
  const open = (file: string, change: (panes: Panes) => Panes) => openWhenRead(queryClient, file, () => actions.update(change));
  switch (tab.kind) {
    case "changes":
      return (
        cwd !== null && (
          <DiffView key={cwd} cwd={cwd} projectId={projectId} onEdit={(file, line) => open(file, (p) => openFile(p, file, line))} onOpenPr={(url) => actions.update((p) => openSide(p, "pr", url))} />
        )
      );
    case "ci":
      return cwd !== null && <CiView key={cwd} cwd={cwd} />;
    case "terminal":
      return cwd !== null && <TerminalView key={cwd} cwd={cwd} />;
    case "browser":
      return <SideBrowser key={tab.id} id={tab.id} visible={browserVisible} />;
    case "files":
      return (
        <FilesView
          key={cwd ?? ""}
          cwd={cwd}
          tab={tab}
          onOpen={(file) => open(file, (p) => openFile(p, file, null))}
          onShow={(file) => (isAttachment(file) ? actions.update((p) => showFile(p, file)) : open(file, (p) => showFile(p, file)))}
          onClose={(file) => actions.update((p) => closeFile(p, file))}
        />
      );
    case "pr":
      return <PullRequestView key={tab.key} url={tab.url} projectId={projectId} onChoose={(url) => actions.update((p) => choosePullRequest(p, tab.key, url))} />;
    case "chat":
      return chat(tab.id);
    case "running":
      return <RunningTab owner={owner} runs={runs} pick={tab.pick} cwd={cwd} onPick={(pick) => actions.update((p) => openRunning(p, pick))} onOpenFile={(file, line) => open(file, (p) => openFile(p, file, line))} />;
    case "new":
      return <NewTab tabKey={tab.key} cwd={cwd} projectId={projectId} canRun={owner !== null} canChat={canChat} coming={coming} actions={actions} />;
  }
}

/** A browser tab's page: hidden while a tab's dragged, or it'd take the pointer from the drag (it's drawn over the app). */
function SideBrowser({ id, visible }: { id: string; visible: boolean }) {
  const dragging = useDragging();
  return <BrowserView id={id} visible={visible && !dragging} />;
}

/** A choice of the New tab's: a large list item, its icon and name; what it shows read as the pointer (or the focus) comes to it. */
/** A New tab choice; Changes with its branch's lines at its right (`lines`). */
function Choice({ icon: Icon, label, lines, read, onChoose }: { icon: LucideIcon; label: string; lines?: { added: number; removed: number } | undefined; read?: () => void; onChoose: () => void }) {
  return (
    <button type="button" className="list-item large side-new-option" onPointerEnter={read} onFocus={read} onClick={onChoose}>
      <Icon size={16} />
      <span className="label">{label}</span>
      {lines && <LineCounts lines={lines} />}
    </button>
  );
}

/**
 * What a new tab can become, all in the middle of the column, in groups 12 apart: Side Chat (beside a chat with a worktree)
 * and Background (beside a chat; one open already goes to its tab); then in pairs Changes and Files, Terminal and Browser, PR
 * and CI (with no folder, Browser and PR alone). Its chat's worktree being made (`coming`), the same as once it's there, from
 * the first frame: one chosen then shows once the folder's there; a side chat, made once it can be.
 */
function NewTab({ tabKey, cwd, projectId, canRun, canChat, coming, actions }: { tabKey: string; cwd: string | null; projectId: string | null; canRun: boolean; canChat: boolean; coming: boolean; actions: SideActions }) {
  // Changes says how many lines its worktree's branch has changed, as its task's tabs count them.
  const statuses = useProjectStatus(projectId);
  const total = cwd ? statuses?.[cwd]?.total : undefined;
  const read = (kind: Kind) => (cwd === null ? undefined : KINDS[kind].read?.(cwd));
  const choose = (kind: Kind) => {
    void api.trackPane(KINDS[kind].pane);
    if (kind === "browser") return actions.openBrowser(tabKey);
    const chosen = () => actions.update((p) => chooseSide(p, tabKey, kind));
    const reading = read(kind);
    if (!reading) return chosen();
    // Once what it shows is read (as the pointer came to it, mostly), so it's drawn whole from its first frame; not waiting
    // long for a slow read (a big diff), which then comes in after.
    void Promise.race([reading, new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(chosen));
  };
  const choice = (kind: Kind) => <Choice key={kind} icon={KINDS[kind].icon} label={KINDS[kind].label} lines={kind === "changes" ? total : undefined} read={() => void read(kind)?.catch(() => {})} onChoose={() => choose(kind)} />;
  const can = (kind: Kind) => cwd !== null || coming || kind === "browser" || kind === "pr";
  const groups = NEW_TAB_GROUPS.map((group) => group.filter(can)).filter((group) => group.length > 0);
  const running = () => {
    void api.trackPane("running");
    actions.update((p) => chooseRunning(p, tabKey));
  };
  // A side chat asked for before its chat's worktree is made: made as soon as it can be.
  const asked = useRef(false);
  useEffect(() => {
    if (!canChat || !asked.current) return;
    asked.current = false;
    actions.newChat(tabKey);
  }, [canChat, actions, tabKey]);
  const newChat = () => {
    void api.trackPane("side_chat");
    if (canChat) actions.newChat(tabKey);
    else asked.current = true;
  };
  return (
    <div className="side-new">
      {(canChat || coming || canRun) && (
        <div className="side-new-group">
          {(canChat || coming) && <Choice icon={MessageSquare} label="Side Chat" onChoose={newChat} />}
          {canRun && <Choice icon={Layers} label="Background" onChoose={running} />}
        </div>
      )}
      {groups.map((group) => (
        <div key={group[0]} className="side-new-group">
          {group.map(choice)}
        </div>
      ))}
    </div>
  );
}
