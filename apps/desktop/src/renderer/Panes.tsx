import { arrayMove } from "@dnd-kit/sortable";
import clsx from "clsx";
import { FileDiff, Files, GitPullRequest, Globe, Plus, SquareTerminal, Workflow, X, type LucideIcon } from "lucide-react";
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
import { openWhenRead, queryClient, useBrowserState } from "./queries";
import type { SideActions } from "./shellActions";
import { chooseSide, choosePullRequest, closeFile, openFile, openSide, showFile, type Panes, type SideTab } from "./sideTabs";
import { SortableTabs, useSortableTab } from "./sortableTabs";
import { TerminalView } from "./TerminalView";
import { useTabScrollbar } from "./tabScrollbar";

type Kind = Exclude<SideTab["kind"], "new">;

/** Each kind of tab's name and icon, its name in usage data, and what it reads before it's drawn, so it's drawn whole. */
const KINDS: Record<Kind, { label: string; icon: LucideIcon; pane: Pane; read?: (cwd: string) => Promise<unknown> }> = {
  changes: { label: "Changes", icon: FileDiff, pane: "changes", read: (cwd) => Promise.all([queryClient.ensureQueryData(diffQuery(cwd, "all")), queryClient.ensureQueryData(commitsQuery(cwd))]) },
  files: { label: "Files", icon: Files, pane: "files", read: (cwd) => queryClient.ensureQueryData(filesQuery(cwd)) },
  browser: { label: "Browser", icon: Globe, pane: "browser" },
  pr: { label: "PR", icon: GitPullRequest, pane: "pull_request" },
  ci: { label: "CI", icon: Workflow, pane: "ci", read: (cwd) => queryClient.ensureQueryData(ciQuery(cwd)) },
  terminal: { label: "Terminal", icon: SquareTerminal, pane: "terminal" },
};

/** What a new tab can become, in pairs a little apart. */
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
}

/** Beside the chat: tabs of changes, the terminal, the browser, pull requests, CI and files. */
export function SidePanel({ panes, toggles, ...props }: SidePanelProps) {
  const tab = panes.side.find((t) => t.key === panes.shown);
  return (
    <section className="pane side" aria-label="Side panel" data-pane="side">
      <SideTabs panes={panes} actions={props.actions} toggles={toggles} />
      <div className="side-body">{tab && <SideBody tab={tab} {...props} />}</div>
    </section>
  );
}

function SideBody({ tab, cwd, projectId, browserVisible, actions }: Omit<SidePanelProps, "panes" | "toggles"> & { tab: SideTab }): ReactNode {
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
    case "new":
      return <NewTab tabKey={tab.key} cwd={cwd} actions={actions} />;
  }
}

/** A tab's name and icon: a pull request's by its number, a browser tab's by its page's title (or host). */
function useTabName(tab: SideTab): { label: string; icon?: LucideIcon } {
  const page = useBrowserState(tab.kind === "browser" ? tab.id : null);
  if (tab.kind === "new") return { label: "New tab" };
  if (tab.kind === "pr" && tab.url) return { label: `PR #${/\/pull\/(\d+)/.exec(tab.url)?.[1] ?? ""}`, icon: GitPullRequest };
  if (tab.kind !== "browser") return KINDS[tab.kind];
  return { label: page?.title.trim() || hostOf(page?.url ?? "about:blank") || "Browser", icon: Globe };
}

const hostOf = (url: string) => (url === "about:blank" ? "" : URL.parse(url)?.host || url);

/** The column's tabs, each with an ×, dragged to another place among them, and a + for a new one; then the header's buttons. */
function SideTabs({ panes, actions, toggles }: { panes: Panes; actions: SideActions; toggles: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(".side-tab.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [panes.shown]);
  const index = (side: SideTab[], key: string) => side.findIndex((t) => t.key === key);
  const scrollbar = useTabScrollbar(list);
  return (
    <Tabs.Root className="bar side-tabs" value={panes.shown ?? ""} activationMode="manual" onValueChange={actions.show}>
      <Tabs.List ref={list} className="side-tab-list" aria-label="Side panel tabs" {...scrollbar.events}>
        <SortableTabs ids={panes.side.map((tab) => tab.key)} onMove={(from, to) => actions.update((p) => ({ ...p, side: arrayMove(p.side, index(p.side, from), index(p.side, to)) }))}>
          {panes.side.map((tab) => (
            <SideTabItem key={tab.key} tab={tab} selected={tab.key === panes.shown} onClose={() => actions.close(tab.key)} />
          ))}
        </SortableTabs>
      </Tabs.List>
      {scrollbar.bar}
      <button type="button" className="icon-button tab-add" aria-label="New tab" onClick={() => actions.update((p) => openSide(p, "new"))}>
        <span className="tab-add-look">
          <Plus size={12} />
        </span>
      </button>
      {toggles}
    </Tabs.Root>
  );
}

/** A tab in the column, dragged by any of it, with an × (a lone new tab's closes the column). */
function SideTabItem({ tab, selected, onClose }: { tab: SideTab; selected: boolean; onClose: () => void }) {
  const { label, icon: Icon } = useTabName(tab);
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
 * What a new tab can become, in the middle of the column (without a folder, a browser tab or a pull request); one open
 * already goes to its tab. What one shows is read as the pointer (or the focus) comes to it.
 */
function NewTab({ tabKey, cwd, actions }: { tabKey: string; cwd: string | null; actions: SideActions }) {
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
  return (
    <div className="side-new">
      {groups.map((group) => (
        <div key={group[0]} className="side-new-group">
          {group.map((kind) => {
            const { label, icon: Icon } = KINDS[kind];
            const preread = () => void read(kind)?.catch(() => {});
            return (
              <button key={kind} type="button" className="list-item large side-new-option" onPointerEnter={preread} onFocus={preread} onClick={() => choose(kind)}>
                <Icon size={16} />
                <span className="label">{label}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
