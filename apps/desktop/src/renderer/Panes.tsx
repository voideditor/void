import { arrayMove } from "@dnd-kit/sortable";
import clsx from "clsx";
import { FileDiff, Files, GitPullRequest, Globe, MessageSquare, Plus, SquareTerminal, Workflow, X, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Pane } from "../shared/types";
import { api } from "./api";
import { isAttachment } from "./attachmentFiles";
import { BrowserView } from "./BrowserView";
import { CiView, ciQuery } from "./CiView";
import { commitsQuery, diffQuery, DiffView } from "./DiffView";
import { FilesView, filesQuery } from "./FilesView";
import { PullRequestView } from "./PullRequestView";
import { openWhenRead, queryClient, useBrowserState, useProjectStatus } from "./queries";
import type { SideActions } from "./shellActions";
import { chooseSide, choosePullRequest, closeFile, openFile, openSide, showFile, type Panes, type SideTab } from "./sideTabs";
import { SortableTabs, useSortableTab } from "./sortableTabs";
import { TerminalView } from "./TerminalView";
import { useShownTabInView, useTabScrollbar } from "./tabScrollbar";
import { LineCounts } from "./LineCounts";

type Kind = Exclude<SideTab["kind"], "new" | "chat">;

/** Each kind of tab's name and icon, its name in usage data, and what it reads before it's drawn, so it's drawn whole. */
const KINDS: Record<Kind, { label: string; icon: LucideIcon; pane: Pane; read?: (cwd: string) => Promise<unknown> }> = {
  changes: { label: "Changes", icon: FileDiff, pane: "changes", read: (cwd) => Promise.all([queryClient.ensureQueryData(diffQuery(cwd, "all")), queryClient.ensureQueryData(commitsQuery(cwd))]) },
  files: { label: "Files", icon: Files, pane: "files", read: (cwd) => queryClient.ensureQueryData(filesQuery(cwd)) },
  browser: { label: "Browser", icon: Globe, pane: "browser" },
  pr: { label: "PR", icon: GitPullRequest, pane: "pull_request" },
  ci: { label: "CI", icon: Workflow, pane: "ci", read: (cwd) => queryClient.ensureQueryData(ciQuery(cwd)) },
  terminal: { label: "Terminal", icon: SquareTerminal, pane: "terminal" },
};

/** What a new tab can become, in pairs a little apart (after New side chat, alone, beside a chat with a worktree). */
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
  /** Its side chats, oldest first (Side Chat 1, Side Chat 2…); and whether there can be another (beside a chat with a worktree). */
  chats: readonly string[];
  canChat: boolean;
  /** Where a side chat goes, in front: it's drawn and kept elsewhere (SideChats.tsx). */
  chat: (id: string) => ReactNode;
}

/** Beside the chat: tabs of changes, the terminal, the browser, pull requests, CI, files and side chats. */
export function SidePanel({ panes, toggles, chats, ...props }: SidePanelProps) {
  const tab = panes.side.find((t) => t.key === panes.shown);
  return (
    <section className="pane side" aria-label="Side panel" data-pane="side">
      <SideTabs panes={panes} chats={chats} actions={props.actions} toggles={toggles} />
      <div className="side-body">{tab && <SideBody tab={tab} {...props} />}</div>
    </section>
  );
}

function SideBody({ tab, cwd, projectId, browserVisible, actions, canChat, chat }: Omit<SidePanelProps, "panes" | "toggles" | "chats"> & { tab: SideTab }): ReactNode {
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
      return <BrowserView key={tab.id} id={tab.id} visible={browserVisible} />;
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
    case "new":
      return <NewTab tabKey={tab.key} cwd={cwd} projectId={projectId} canChat={canChat} actions={actions} />;
  }
}

/** A tab's name and icon: a pull request's by its number, a browser tab's by its page's title (or host), a side chat's by its place among them. */
function useTabName(tab: SideTab, chats: readonly string[]): { label: string; icon?: LucideIcon } {
  const page = useBrowserState(tab.kind === "browser" ? tab.id : null);
  if (tab.kind === "new") return { label: "New tab" };
  if (tab.kind === "chat") return { label: `Side Chat ${chats.indexOf(tab.id) + 1}`, icon: MessageSquare };
  if (tab.kind === "pr" && tab.url) return { label: `PR #${/\/pull\/(\d+)/.exec(tab.url)?.[1] ?? ""}`, icon: GitPullRequest };
  if (tab.kind !== "browser") return KINDS[tab.kind];
  return { label: page?.title.trim() || hostOf(page?.url ?? "about:blank") || "Browser", icon: Globe };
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

/**
 * What a new tab can become, in the middle of the column (without a folder, a browser tab or a pull request): first, beside a
 * chat with a worktree, a side chat; one open already goes to its tab. What one shows is read as the pointer (or the focus)
 * comes to it.
 */
function NewTab({ tabKey, cwd, projectId, canChat, actions }: { tabKey: string; cwd: string | null; projectId: string | null; canChat: boolean; actions: SideActions }) {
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
  const groups = NEW_TAB_GROUPS.map((group) => group.filter((kind) => cwd !== null || kind === "browser" || kind === "pr")).filter((group) => group.length > 0);
  const newChat = () => {
    void api.trackPane("side_chat");
    actions.newChat(tabKey);
  };
  return (
    <div className="side-new">
      {canChat && (
        <div className="side-new-group">
          <button type="button" className="list-item large side-new-option" onClick={newChat}>
            <MessageSquare size={16} />
            <span className="label">Side Chat</span>
          </button>
        </div>
      )}
      {groups.map((group) => (
        <div key={group[0]} className="side-new-group">
          {group.map((kind) => {
            const { label, icon: Icon } = KINDS[kind];
            const preread = () => void read(kind)?.catch(() => {});
            return (
              <button key={kind} type="button" className="list-item large side-new-option" onPointerEnter={preread} onFocus={preread} onClick={() => choose(kind)}>
                <Icon size={16} />
                <span className="label">{label}</span>
                {kind === "changes" && total && <LineCounts lines={total} />}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
