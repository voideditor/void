import { Layers, MessageSquare, type LucideIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Panel, Separator } from "react-resizable-panels";
import { flushSync } from "react-dom";
import type { Pane } from "../shared/types";
import { api } from "./api";
import { isAttachment } from "./attachmentFiles";
import { BrowserView } from "./BrowserView";
import { CiView, ciQuery } from "./CiView";
import { DiffView, readChanges } from "./DiffView";
import { FilesView } from "./FilesView";
import { FindBar, FindPlace, useFind, type FindScope } from "./find/FindBar";
import { KeptViews } from "./kept";
import { isBehind, useLinkedPreviews } from "./LinkedPreviews";
import { PullRequestView } from "./PullRequestView";
import { filesQuery, openWhenRead, prsQuery, queryClient, useProjectStatus } from "./queries";
import { RunningTab, useRunningCount } from "./RunningTab";
import type { SideActions } from "./shellActions";
import type { Column, KeptTabs } from "./SideChats";
import { DropZone, NAMES, SideDrag, SideTabs, useDragging, type Kind } from "./SideTabBar";
import { chooseRunning, chooseSide, choosePullRequest, firstOf, closeFile, isKept, openFile, openRunning, openSide, pickPrPart, showFile, showSource, type KeptTab, type Panes, type Place, type SideTab } from "./sideTabs";
import { TerminalView } from "./TerminalView";
import { LineCounts } from "./LineCounts";
import { ariaKeys, SIDE_KEYS } from "./sideKeys";
import { Keys } from "./ui/Keys";
import { putOutIn } from "./ui/light";
import { Split } from "./ui/Split";

/**
 * Each kind of tab's name and icon (SideTabBar's), its name in usage data, and what it reads before it's drawn (the
 * worktree's, `cwd`, null without one; or the project's), so it's drawn whole.
 */
const KINDS: Record<Kind, { label: string; icon: LucideIcon; pane: Pane; read?: (cwd: string | null, projectId: string | null) => Promise<unknown> | undefined }> = {
  changes: { ...NAMES.changes, pane: "changes", read: (cwd) => (cwd === null ? undefined : readChanges(cwd)) },
  files: { ...NAMES.files, pane: "files", read: (cwd) => (cwd === null ? undefined : queryClient.ensureQueryData(filesQuery(cwd))) },
  browser: { ...NAMES.browser, pane: "browser" },
  pr: { ...NAMES.pr, pane: "pull_request", read: (_cwd, projectId) => queryClient.ensureQueryData(prsQuery(projectId)) },
  ci: { ...NAMES.ci, pane: "ci", read: (cwd) => (cwd === null ? undefined : queryClient.ensureQueryData(ciQuery(cwd))) },
  terminal: { ...NAMES.terminal, pane: "terminal" },
};

/** The New tab's choices for working by hand, in pairs under its chat's: with no folder, Browser and PR alone. */
const NEW_TAB_GROUPS: Kind[][] = [["changes", "files"], ["terminal", "browser"], ["pr", "ci"]];

interface SidePanelProps {
  panes: Panes;
  /** The column's folder (the shown chat's: its changes, CI and terminal are its), project, chat and actions (columnOf). */
  at: Column;
  /** The header's buttons, at the right of the column's tabs. */
  toggles: ReactNode;
  /** Its side chats, oldest first (Side Chat 1, Side Chat 2…); and whether there can be another (beside a chat with a worktree). */
  chats: readonly string[];
  canChat: boolean;
  /** Its chat's worktree being made: what needs it is offered all the same (so a new tab's choices never change once shown), done once it's there. */
  coming: boolean;
  /** Where a side chat goes, in front: it's drawn and kept elsewhere (SideChats.tsx). */
  chat: (id: string) => ReactNode;
  /** Where a tab kept as it was left goes, in front (isKept): it's drawn and kept elsewhere too (KeptTabViews). */
  kept: (key: string) => ReactNode;
}

/**
 * Beside the chat: tabs of its changes, the terminal, the browser, pull requests, CI, files, side chats and Running; split (a tab dragged to its bottom: SideTabBar), two halves one over the other, each its own tabs, the line between
 * them dragged to size them; one half's last tab dragged to the other, it's one again.
 */
export function SidePanel({ panes, toggles, chats, ...props }: SidePanelProps) {
  // A tab lit in one chat's column isn't in another's: the same kind's tab there is the same element, drawn again.
  const { column } = props.at;
  const section = useRef<HTMLElement>(null);
  useLayoutEffect(() => putOutIn(section.current), [column]);
  return (
    <section ref={section} className="pane side" aria-label="Side panel" data-pane="side" data-column={column}>
      <SideDrag panes={panes} chats={chats} actions={props.at.actions}>
        <Split orientation="vertical" className="side-split">
          <Panel id="side-top" minSize="120px" className="side-half">
            <SideHalf place="top" panes={panes} chats={chats} toggles={toggles} {...props} />
          </Panel>
          {panes.low && <Separator className="split-handle-row" />}
          {panes.low && (
            <Panel id="side-low" minSize="120px" className="side-half">
              <SideHalf place="low" panes={panes} chats={chats} {...props} />
            </Panel>
          )}
        </Split>
      </SideDrag>
    </section>
  );
}

/** A half: its tabs, then its tab shown; where a dragged tab goes into it (not split: the column's bottom half, splitting it). */
function SideHalf({ place, panes, chats, toggles, ...props }: Omit<SidePanelProps, "toggles"> & { place: Place; toggles?: ReactNode }) {
  const half = place === "low" && panes.low ? panes.low : panes;
  const tab = half.side.find((t) => t.key === half.shown);
  // ⌘F here: its tab's own find (docs/design.md, Find); a browser tab's in its page, its bar under its toolbar.
  const find = useFind(`side:${props.at.column}\n${tab?.key ?? ""}`, tab?.kind === "browser" ? tab.id : undefined);
  return (
    <>
      <SideTabs panes={panes} place={place} chats={chats} actions={props.at.actions} toggles={toggles} />
      <div className="side-body" data-place={place}>
        {tab && <SideBody tab={tab} find={find} {...props} />}
        <FindPlace find={find} region="side" bar={tab?.kind !== "browser"} />
        {panes.low ? <DropZone place={place} /> : <DropZone place="low" below />}
      </div>
    </>
  );
}

function SideBody({ tab, find, at: { column, cwd, projectId, actions, owner, runs }, canChat, coming, chat, kept }: Omit<SidePanelProps, "panes" | "toggles" | "chats"> & { tab: SideTab; find: FindScope }): ReactNode {
  if (isKept(tab)) return kept(tab.key);
  switch (tab.kind) {
    case "terminal":
      return cwd !== null && <TerminalView key={cwd} cwd={cwd} />;
    case "browser":
      return <SideBrowser key={tab.id} id={tab.id} chat={owner} onBehind={(preview) => actions.previewBehind(preview, owner, tab.id)} find={find.state.open && <FindBar find={find} />} />;
    case "chat":
      return chat(tab.id);
    case "new":
      return <NewTab key={`${column}\n${tab.key}`} column={column} tabKey={tab.key} cwd={cwd} projectId={projectId} chat={owner} runs={runs} canChat={canChat} coming={coming} actions={actions} />;
  }
}

/**
 * What a tab kept as it was left shows (isKept), for its column (`at`): its changes, files, pull request, CI or Running.
 * What it opens or picks goes to its own column, wherever the user is by then.
 */
function keptView(tab: KeptTab, { column, cwd, projectId, actions, owner, turn, runs }: Column): ReactNode {
  const update = (change: (panes: Panes) => Panes) => actions.update(change, column);
  const goTo = (change: (panes: Panes) => Panes) => actions.goTo(change, column);
  /** A file shown in Files: from Files itself, or from another tab, which goes there. */
  const open = (file: string, change: (panes: Panes) => Panes) => openWhenRead(queryClient, file, () => (tab.kind === "files" ? update : goTo)(change), cwd);
  switch (tab.kind) {
    case "changes":
      return (
        cwd !== null && (
          <DiffView key={cwd} cwd={cwd} projectId={projectId} asked={tab.at !== undefined && (tab.commit || tab.file) ? { commit: tab.commit, at: tab.at, turn: tab.turn, file: tab.file } : undefined} latest={turn} onEdit={(file, line) => open(file, (p) => openFile(p, file, line, true))} onOpenPr={(url) => goTo((p) => openSide(p, "pr", url))} />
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
          onOpen={(file, line) => open(file, (p) => openFile(p, file, line))}
          onSource={(file, on) => update((p) => showSource(p, file, on))}
          onShow={(file) => (isAttachment(file) ? update((p) => showFile(p, file)) : open(file, (p) => showFile(p, file)))}
          onClose={(file) => update((p) => closeFile(p, file))}
        />
      );
    case "pr":
      return <PullRequestView key={tab.key} url={tab.url} part={tab.part} reveal={tab.reveal} projectId={projectId} onChoose={(url) => update((p) => choosePullRequest(p, tab.key, url))} onPart={(part) => update((p) => pickPrPart(p, tab.key, part))} />;
    case "running":
      return <RunningTab owner={owner} runs={runs} pick={tab.pick} cwd={cwd} onPick={(pick) => update((p) => openRunning(p, pick))} onOpenFile={(file, line) => open(file, (p) => openFile(p, file, line))} onOpenBot={actions.openBot} />;
  }
}

/**
 * The tabs kept as they were left (useKeptTabs), each drawn into its box: those in front of the column shown (one in each
 * half, split) as its column has them now, the others as they were last drawn there (nothing in them can be picked till
 * they're in front again, when they're drawn anew), so they aren't drawn again for each change to what's shown.
 */
export function KeptTabViews({ kept: { kept, boxes, shown, tabOf }, at }: { kept: KeptTabs; at: Column }) {
  const view = (id: string) => {
    const tab = shown.includes(id) ? tabOf(id) : undefined;
    return tab && isKept(tab) ? keptView(tab, at) : undefined;
  };
  return <KeptViews kept={kept} boxes={boxes} shown={shown} view={view} />;
}

/**
 * A browser tab's page: hidden while a tab's dragged, or it'd take the pointer from the drag (it's drawn over the app). Its
 * find's bar (`find`) under its toolbar.
 */
function SideBrowser({ id, chat, onBehind, find }: { id: string; chat: string | null; onBehind: (preview: string) => void; find: ReactNode }) {
  const dragging = useDragging();
  return <BrowserView id={id} chat={chat} onBehind={onBehind} visible={!dragging} find={find} />;
}

/**
 * A choice of the New tab's (`behind`: with ⌘ or ⇧ held, its tab made behind this one, which stays: sideTabs.ts addBehind): a large
 * list item, its icon and name, then its `count`, and at its right its key if it has one (Side Chat's and Terminal's: sideKeys.ts),
 * as a menu's entry has its own; what it shows read as the pointer (or the focus) comes to it.
 */
function Choice({ icon: Icon, label, count, keys, read, onChoose }: { icon: LucideIcon; label: string; count?: ReactNode; keys?: string | undefined; read?: () => void; onChoose: (behind: boolean) => void }) {
  return (
    <button type="button" className="list-item large side-new-option" aria-keyshortcuts={keys ? ariaKeys(keys) : undefined} onPointerEnter={read} onFocus={read} onClick={(e) => onChoose(isBehind(e))}>
      <Icon size={16} />
      <span className="label">{label}</span>
      {count}
      {keys && <Keys keys={keys} className="side-new-key" hidden />}
    </button>
  );
}

/** How many, after a choice's name, in words for a screen reader (`what`); none, nothing. */
const counted = (n: number | undefined, what: string) => (n ? <span className="count" role="img" aria-label={`${n} ${what}`}>{n}</span> : undefined);

/**
 * What a new tab can become, all in the middle of the column, in groups 12 apart: Side Chat (beside a chat with a worktree)
 * and Background (beside a chat; one open already goes to its tab); then in pairs Changes and Files, Terminal and Browser,
 * PR and CI (with no folder, Browser and PR alone). While the worktree is being made, its choices are already available.
 */
function NewTab({ column, tabKey, cwd, projectId, chat, runs, canChat, coming, actions }: { column: string; tabKey: string; cwd: string | null; projectId: string | null; chat: string | null; runs: Column["runs"]; canChat: boolean; coming: boolean; actions: SideActions }) {
  // Changes says how many lines its worktree has changed since it was made, as All changes (what it shows first) counts them;
  // Browser, how many previews it offers, empty (LinkedPreviews); Background, how many it has under Running.
  const statuses = useProjectStatus(projectId);
  const lines = cwd ? statuses?.[cwd]?.total : undefined;
  const previews = useLinkedPreviews(chat)?.length;
  const going = useRunningCount(chat, runs);
  const counts: Partial<Record<Kind, ReactNode>> = {
    changes: lines && <LineCounts lines={lines} />,
    browser: counted(previews, previews === 1 ? "preview" : "previews"),
  };
  const read = (kind: Kind) => KINDS[kind].read?.(cwd, projectId);
  const choose = (kind: Kind, behind: boolean) => {
    void api.trackPane(KINDS[kind].pane);
    if (kind === "browser") return actions.openBrowser(tabKey, behind);
    if (behind) return actions.behind(tabKey, firstOf(kind), column);
    const chosen = () => actions.goTo((p) => chooseSide(p, tabKey, kind), column);
    const reading = read(kind);
    if (!reading) return chosen();
    // Once what it shows is read (as the pointer came to it, mostly), so it's drawn whole from its first frame; not waiting
    // long for a slow read (a big diff), which then comes in after.
    void Promise.race([reading, new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(chosen));
  };
  const choice = (kind: Kind) => <Choice key={kind} icon={KINDS[kind].icon} label={KINDS[kind].label} count={counts[kind]} keys={SIDE_KEYS[kind]} read={() => void read(kind)?.catch(() => {})} onChoose={(behind) => choose(kind, behind)} />;
  const can = (kind: Kind) => cwd !== null || coming || kind === "browser" || kind === "pr";
  const groups = NEW_TAB_GROUPS.map((group) => group.filter(can)).filter((group) => group.length > 0);
  const running = (behind: boolean) => {
    void api.trackPane("running");
    if (behind) return actions.behind(tabKey, firstOf("running"));
    actions.goTo((p) => chooseRunning(p, tabKey));
  };
  // A side chat asked for before its chat's worktree is made: made as soon as it can be.
  const asked = useRef<{ behind: boolean } | null>(null);
  useEffect(() => {
    if (!canChat || !asked.current) return;
    const { behind } = asked.current;
    asked.current = null;
    actions.newChat(tabKey, behind);
  }, [canChat, actions, tabKey]);
  const newChat = (behind: boolean) => {
    void api.trackPane("side_chat");
    if (canChat) actions.newChat(tabKey, behind);
    else asked.current = { behind };
  };
  return (
    <div className="side-new">
      {(canChat || coming || chat !== null) && (
        <div className="side-new-group">
          {(canChat || coming) && <Choice icon={MessageSquare} label="Side Chat" keys={SIDE_KEYS.chat} onChoose={newChat} />}
          {chat !== null && <Choice icon={Layers} label="Background" count={counted(going, "running")} onChoose={running} />}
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
