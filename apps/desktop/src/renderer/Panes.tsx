import { arrayMove } from "@dnd-kit/sortable";
import clsx from "clsx";
import { FileDiff, Files, GitPullRequest, Globe, Layers, MessageSquare, Plus, SquareTerminal, Workflow, X, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Pane } from "../shared/types";
import { api } from "./api";
import { isAttachment } from "./attachmentFiles";
import { BrowserView } from "./BrowserView";
import { CiView, ciQuery } from "./CiView";
import { readChanges } from "./changesFirst";
import { DiffView } from "./DiffView";
import { FilesView } from "./FilesView";
import { KeptViews } from "./kept";
import { prsQuery, PullRequestView } from "./PullRequestView";
import { filesQuery, openWhenRead, queryClient, useBrowserState, useProjectStatus, whenPrRead } from "./queries";
import { RunningTab } from "./RunningTab";
import type { SideActions } from "./shellActions";
import type { Column, KeptTabs } from "./SideChats";
import { chooseRunning, chooseSide, choosePullRequest, closeFile, isKept, openFile, openRunning, openSide, pickPrPart, showFile, type KeptTab, type Panes, type SideTab } from "./sideTabs";
import { SortableTabs, useSortableTab } from "./sortableTabs";
import { TerminalView } from "./TerminalView";
import { useShownTabInView, useTabScrollbar } from "./tabScrollbar";
import { LineCounts } from "./LineCounts";

/** The kinds a new tab can become as they are; Running and a side chat are made otherwise. */
type Kind = Exclude<SideTab["kind"], "new" | "chat" | "running">;

/**
 * Each kind of tab's name and icon, its name in usage data, and what it reads before it's drawn (the worktree's, `cwd`, null
 * without one; or the project's), so it's drawn whole.
 */
const KINDS: Record<Kind, { label: string; icon: LucideIcon; pane: Pane; read?: (cwd: string | null, projectId: string | null) => Promise<unknown> | undefined }> = {
  changes: { label: "Changes", icon: FileDiff, pane: "changes", read: (cwd) => (cwd === null ? undefined : readChanges(cwd)) },
  files: { label: "Files", icon: Files, pane: "files", read: (cwd) => (cwd === null ? undefined : queryClient.ensureQueryData(filesQuery(cwd))) },
  browser: { label: "Browser", icon: Globe, pane: "browser" },
  pr: { label: "PR", icon: GitPullRequest, pane: "pull_request", read: (_cwd, projectId) => queryClient.ensureQueryData(prsQuery(projectId)) },
  ci: { label: "CI", icon: Workflow, pane: "ci", read: (cwd) => (cwd === null ? undefined : queryClient.ensureQueryData(ciQuery(cwd))) },
  terminal: { label: "Terminal", icon: SquareTerminal, pane: "terminal" },
};

/** The New tab's choices for working by hand, in pairs under its chat's: with no folder, Browser and PR alone. */
const NEW_TAB_GROUPS: Kind[][] = [["changes", "files"], ["terminal", "browser"], ["pr", "ci"]];

interface SidePanelProps {
  panes: Panes;
  /** The column's folder (the shown chat's: its changes, CI and terminal are its), project, chat and actions (columnOf). */
  at: Column;
  /** False while a dialog covers the app: the browser's page is drawn over it. */
  browserVisible: boolean;
  /** The header's buttons, at the right of the column's tabs. */
  toggles: ReactNode;
  /** Its side chats, oldest first (Side Chat 1, Side Chat 2…); and whether there can be another (beside a chat with a worktree). */
  chats: readonly string[];
  canChat: boolean;
  /** Where a side chat goes, in front: it's drawn and kept elsewhere (SideChats.tsx). */
  chat: (id: string) => ReactNode;
  /** Where a tab kept as it was left goes, in front (isKept): it's drawn and kept elsewhere too (KeptTabViews). */
  kept: (key: string) => ReactNode;
}

/** Beside the chat: tabs of changes, the terminal, the browser, pull requests, CI, files, side chats and Running. */
export function SidePanel({ panes, toggles, chats, ...props }: SidePanelProps) {
  const tab = panes.side.find((t) => t.key === panes.shown);
  return (
    <section className="pane side" aria-label="Side panel" data-pane="side">
      <SideTabs panes={panes} chats={chats} actions={props.at.actions} toggles={toggles} />
      <div className="side-body">{tab && <SideBody tab={tab} {...props} />}</div>
    </section>
  );
}

function SideBody({ tab, at: { cwd, projectId, actions, owner }, browserVisible, canChat, chat, kept }: Omit<SidePanelProps, "panes" | "toggles" | "chats"> & { tab: SideTab }): ReactNode {
  if (isKept(tab)) return kept(tab.key);
  switch (tab.kind) {
    case "terminal":
      return cwd !== null && <TerminalView key={cwd} cwd={cwd} />;
    case "browser":
      return <BrowserView key={tab.id} id={tab.id} visible={browserVisible} />;
    case "chat":
      return chat(tab.id);
    case "new":
      return <NewTab tabKey={tab.key} cwd={cwd} projectId={projectId} canRun={owner !== null} canChat={canChat} actions={actions} />;
  }
}

/**
 * What a tab kept as it was left shows (isKept), for its column (`at`): its changes, files, pull request, CI or Background.
 * What it opens or picks goes to its own column, wherever the user is by then.
 */
function keptView(tab: KeptTab, { column, cwd, projectId, actions, owner, runs }: Column): ReactNode {
  const update = (change: (panes: Panes) => Panes) => actions.update(change, column);
  const open = (file: string, change: (panes: Panes) => Panes) => openWhenRead(queryClient, file, () => update(change), cwd);
  switch (tab.kind) {
    case "changes":
      return (
        cwd !== null && (
          <DiffView key={cwd} cwd={cwd} projectId={projectId} onEdit={(file, line) => open(file, (p) => openFile(p, file, line))} onOpenPr={(url) => whenPrRead(url, projectId, () => update((p) => openSide(p, "pr", url)))} />
        )
      );
    case "ci":
      return cwd !== null && <CiView key={cwd} cwd={cwd} />;
    case "files":
      return (
        <FilesView
          key={cwd ?? ""}
          cwd={cwd}
          tab={tab}
          onOpen={(file) => open(file, (p) => openFile(p, file, null))}
          onShow={(file) => (isAttachment(file) ? update((p) => showFile(p, file)) : open(file, (p) => showFile(p, file)))}
          onClose={(file) => update((p) => closeFile(p, file))}
        />
      );
    case "pr":
      return <PullRequestView key={tab.key} url={tab.url} part={tab.part} projectId={projectId} onChoose={(url) => update((p) => choosePullRequest(p, tab.key, url))} onPart={(part) => update((p) => pickPrPart(p, tab.key, part))} />;
    case "running":
      return <RunningTab owner={owner} runs={runs} pick={tab.pick} cwd={cwd} onPick={(pick) => update((p) => openRunning(p, pick))} onOpenFile={(file, line) => open(file, (p) => openFile(p, file, line))} />;
  }
}

/**
 * The tabs kept as they were left (useKeptTabs), each drawn into its box: the one in front of the column shown as its column
 * has it now, the others as they were last drawn there (nothing in them can be picked till they're in front again, when
 * they're drawn anew), so they aren't drawn again for each change to what's shown.
 */
export function KeptTabViews({ kept: { kept, boxes, shown, tabOf }, at }: { kept: KeptTabs; at: Column }) {
  const view = (id: string) => {
    const tab = id === shown ? tabOf(id) : undefined;
    return tab && isKept(tab) ? keptView(tab, at) : undefined;
  };
  return <KeptViews kept={kept} boxes={boxes} shown={shown} view={view} />;
}

type TabName = { label: string; icon?: LucideIcon };

/** A tab's name and icon: a browser tab's by its page's title (or host), the rest's (plainTabName). */
function useTabName(tab: SideTab, chats: readonly string[]): TabName {
  const page = useBrowserState(tab.kind === "browser" ? tab.id : null);
  if (tab.kind === "browser") return { label: page?.title.trim() || hostOf(page?.url ?? "about:blank") || "Browser", icon: Globe };
  return plainTabName(tab, chats);
}

/** A new tab's, Running's, a side chat's by its place among them, a pull request's by its number, and each kind's own. */
function plainTabName(tab: Exclude<SideTab, { kind: "browser" }>, chats: readonly string[]): TabName {
  if (tab.kind === "new") return { label: "New tab" };
  if (tab.kind === "running") return { label: "Background", icon: Layers };
  if (tab.kind === "chat") return { label: `Side Chat ${chats.indexOf(tab.id) + 1}`, icon: MessageSquare };
  // "PR 12", no "#": a tab's name, as every tab's is, plain words.
  if (tab.kind === "pr" && tab.url) return { label: `PR ${/\/pull\/(\d+)/.exec(tab.url)?.[1] ?? ""}`, icon: GitPullRequest };
  return KINDS[tab.kind];
}

const hostOf = (url: string) => (url === "about:blank" ? "" : URL.parse(url)?.host || url);

/** The column's tabs, each with an ×, dragged to another place among them, and a + for a new one; then the header's buttons. */
function SideTabs({ panes, chats, actions, toggles }: { panes: Panes; chats: readonly string[]; actions: SideActions; toggles: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(".side-tab.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [panes.shown]);
  const index = (side: SideTab[], key: string) => side.findIndex((t) => t.key === key);
  const scrollbar = useTabScrollbar(list);
  useShownTabInView(list, panes.shown);
  return (
    <Tabs.Root className="bar side-tabs" value={panes.shown ?? ""} activationMode="manual" onValueChange={actions.show}>
      <Tabs.List ref={list} className="side-tab-list" aria-label="Side panel tabs" {...scrollbar.events}>
        <SortableTabs ids={panes.side.map((tab) => tab.key)} onMove={(from, to) => actions.update((p) => ({ ...p, side: arrayMove(p.side, index(p.side, from), index(p.side, to)) }))}>
          {panes.side.map((tab) => (
            <SideTabItem key={tab.key} tab={tab} chats={chats} selected={tab.key === panes.shown} onClose={() => actions.close(tab.key)} />
          ))}
        </SortableTabs>
      </Tabs.List>
      {scrollbar.bar}
      <button type="button" className="icon-button small tab-add" aria-label="New tab" onClick={() => actions.update((p) => openSide(p, "new"))}>
        <Plus size={14} />
      </button>
      {toggles}
    </Tabs.Root>
  );
}

/** A tab in the column, dragged by any of it, with an × (a lone new tab's closes the column; a side chat's closes it). */
function SideTabItem({ tab, chats, selected, onClose }: { tab: SideTab; chats: readonly string[]; selected: boolean; onClose: () => void }) {
  const { label, icon: Icon } = useTabName(tab, chats);
  const { ref, style, listeners, dragging } = useSortableTab(tab.key);
  return (
    <div
      ref={ref}
      style={style}
      className={clsx("side-tab", selected && "selected", dragging && "dragging")}
      data-side-tab={tab.kind}
      {...listeners}
      onAuxClick={(e) => e.button === 1 && onClose()}
    >
      <Tabs.Trigger value={tab.key} className="side-tab-main">
        {Icon && <Icon size={13} />}
        <span className="label">{label}</span>
      </Tabs.Trigger>
      <button type="button" className="side-tab-close" aria-label={`Close ${label}`} onClick={onClose}>
        <X size={12} />
      </button>
    </div>
  );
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
 * and Background (beside a chat; one open already goes to its tab); then in pairs Changes and Files, Terminal and Browser,
 * PR and CI (with no folder, Browser and PR alone).
 */
function NewTab({ tabKey, cwd, projectId, canRun, canChat, actions }: { tabKey: string; cwd: string | null; projectId: string | null; canRun: boolean; canChat: boolean; actions: SideActions }) {
  // Changes says how many lines its worktree's branch has changed, as its task's tabs count them.
  const statuses = useProjectStatus(projectId);
  const total = cwd ? statuses?.[cwd]?.total : undefined;
  const read = (kind: Kind) => KINDS[kind].read?.(cwd, projectId);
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
  const groups = NEW_TAB_GROUPS.map((group) => group.filter((kind) => cwd !== null || kind === "browser" || kind === "pr")).filter((group) => group.length > 0);
  const running = () => {
    void api.trackPane("running");
    actions.update((p) => chooseRunning(p, tabKey));
  };
  const newChat = () => {
    void api.trackPane("side_chat");
    actions.newChat(tabKey);
  };
  return (
    <div className="side-new">
      {(canChat || canRun) && (
        <div className="side-new-group">
          {canChat && <Choice icon={MessageSquare} label="Side Chat" onChoose={newChat} />}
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
