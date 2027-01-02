import clsx from "clsx";
import { Plus } from "lucide-react";
import { Tabs } from "radix-ui";
import { useMemo, useRef, useState, type HTMLAttributes, type MouseEvent, type ReactNode, type RefObject } from "react";
import type { AgentThread } from "../shared/types";
import { LineCounts } from "./LineCounts";
import { NameInput } from "./NameInput";
import { ariaKeys, NEW_AGENT_KEYS } from "./sideKeys";
import { dragFrom, tabBarTarget, useDropSpot, useDropTarget, type BarTab, type Dragged, type DropTarget, type Onto } from "./sessionDrag";
import type { ChatState } from "../shared/sessionState";
import { IconIn, markOf } from "./stateIcons";
import { useShownTabInView, useTabScrollbar } from "./tabScrollbar";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";
import { TabClose } from "./ui/TabClose";

/** The boards' column's key (theirs, beside a box: it goes with the chat the box starts). */
export const NEW_TAB = "new";

export const agentKey = (thread: AgentThread) => `${thread.agent}:${thread.id}`;

/**
 * A tab's ×: none without a close action, null or undefined (a teammate's session's tabs: theirs to close), its room its
 * state's, kept, so the tab's as wide either way; never a × that can't close (the user's call, Dec 31).
 */
type CloseAction = (() => void) | null | undefined;

/** A task's agent, as its tab in the task's header: picked, it shows the agent's chat; its × deletes its branch, asking first. */
export interface AgentTab {
  /** Its branch's worktree. */
  key: string;
  label: string;
  /** What its agent's doing (taskTabs.ts tabState): asking you, cut off by a quit, at work, or new to you. */
  state?: ChatState | null | undefined;
  onPick: () => void;
  /** Only the owner can close an agent on a shared task. */
  onClose?: CloseAction;
  /** Its worktree's lines not committed yet: at its end, while there are any. */
  lines?: Lines | undefined;
  /** As it's reached (pointed at, or by the keyboard): what picking it shows read (its chat's messages: readAhead). */
  read?: (() => void) | undefined;
  /** Its chat renamed, double-clicked (taskTabs.ts renameOf): a chat of yours; none, not renamed here. */
  onRename?: ((title: string) => void) | undefined;
  /**
   * Dragged (sessionDrag.tsx): along its bar, its place among its tabs; out to the sidebar, a session of its own; onto another
   * session, that one's tab. The session's own tab's, the whole session's. None on one that isn't yours.
   */
  drag?: Dragged | null | undefined;
}

type Lines = { added: number; removed: number };

export const agentTabValue = (key: string) => `agent:${key}`;

/**
 * Across the chat's header: the session's own tab, first, named as the session is (`label`), then its other tabs, each named
 * as its chat is, then + for another (⌘T), always in sight: however many tabs there are, only they scroll.
 */
export function MainTabs({ view, label, state, lines, read, onChange, onClose, onRename, agents = [], onAddAgent, into, drag }: {
  /**
   * The bar's own chat (`over`), yours: another chat dropped on the bar goes under it, one of its tabs goes where it's let go
   * among them (sessionDrag.tsx).
   */
  into?: Onto | undefined;
  /** The bar's own tab dragged: its chat, the agents under it with it (its row's drag). */
  drag?: Dragged | null | undefined;
  /** The bar's own tab's name: its chat's title, as its row has it. */
  label: string;
  /** The chat's own lines (its branch's, AgentTab's), on its tab. */
  lines?: Lines | undefined;
  /** As its tab's reached (AgentTab's). */
  read?: (() => void) | undefined;
  /** The tab shown: the chat's, or an agent's (`agentTabValue`). */
  view: string;
  state?: AgentTab["state"];
  onChange: () => void;
  /** The owner can archive the session after confirming. */
  onClose?: CloseAction;
  /** The bar's own chat renamed, its tab double-clicked (AgentTab's). */
  onRename?: ((title: string) => void) | undefined;
  agents?: AgentTab[] | undefined;
  onAddAgent?: (() => void) | undefined;
}) {
  const list = useRef<HTMLDivElement>(null);
  const scrollbar = useTabScrollbar(list);
  useShownTabInView(list, view);
  const tabs: (AgentTab & { value: string })[] = [
    { key: "chat", value: "chat", label, state, onPick: onChange, lines, read, onClose, onRename, drag },
    ...agents.map((agent) => ({ ...agent, value: agentTabValue(agent.key) })),
  ];
  const drop = useDropTarget("tabs", useTabBar(into, agents, list));
  const spot = useDropSpot("tabs");
  return (
    <Tabs.Root className="main-tabs" value={view} activationMode="manual" onValueChange={(value) => tabs.find((t) => t.value === value)?.onPick()} {...drop}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="Task chats" {...scrollbar.events}>
        {tabs.map(({ key, value, label, state: doing, onPick, onClose, onRename: rename, lines: counts, read: reach, drag: dragged }, i) => {
          // Its status, as its row in the sidebar has it (the user's call, Dec 22: "the state should be reflected in the tab too").
          const icon = <IconIn className="tab-mark" {...markOf(doing ?? null)} />;
          // Its place's name (the session's own, then 1 on), for the checks that pick a tab by its place: never shown.
          const place = i === 0 ? "Main agent" : `Agent ${i}`;
          return <TabItem key={key} value={value} label={label} icon={icon} selected={value === view} onPick={onPick} onClose={onClose} onRename={rename} lines={counts} onPointerEnter={reach} onFocus={reach} data-place={place} data-insert={insertAt(spot, i, tabs.length)} {...dragFrom(dragged ? { ...dragged, icon } : null)} />;
        })}
      </Tabs.List>
      {scrollbar.bar}
      {/* Outside what scrolls, as the column's + is: right after the last tab while they fit, at the bar's end while they scroll. */}
      {onAddAgent && (
        <Tip label={<>New agent<Keys keys={NEW_AGENT_KEYS} className="tip-keys" /></>} side="bottom">
          <button type="button" className="icon-button small main-tab-add" aria-label="New agent" aria-keyshortcuts={ariaKeys(NEW_AGENT_KEYS)} onClick={onAddAgent}><Plus size={14} /></button>
        </Tip>
      )}
    </Tabs.Root>
  );
}

/** Where a tab dragged along the bar would go, as the `i`th of `count` tabs shows it: a line before it, or after the last. */
function insertAt(spot: number | null, i: number, count: number): "before" | "after" | undefined {
  if (spot === i) return "before";
  return spot === count && i === count - 1 ? "after" : undefined;
}

/**
 * The bar as a place a drag ends (sessionDrag.tsx tabBarTarget): its own chat's, yours (`into`), its tabs after its own in their
 * order, each with the chat it reports to (`agents`' chats: every agent of its session's), as the bar draws them (`list`'s).
 */
function useTabBar(into: Onto | undefined, agents: readonly AgentTab[], list: RefObject<HTMLDivElement | null>): DropTarget | null {
  const { chat, projectId = null, over = null } = into ?? {};
  const family = agents.flatMap((a) => (a.drag ? [`${a.drag.id}>${a.drag.over ?? ""}`] : []));
  const key = family.join(",");
  return useMemo(() => {
    if (!chat) return null;
    const tabs = (key ? key.split(",") : []).map((tab): BarTab => {
      const [id = "", by = ""] = tab.split(">");
      return { id, over: by || null };
    });
    return tabBarTarget({ chat, projectId, over }, { family: tabs, tabs: () => [...(list.current?.querySelectorAll(".main-tab-item") ?? [])] });
  }, [chat, projectId, over, key, list]);
}

interface TabItemProps extends HTMLAttributes<HTMLDivElement> {
  value: string;
  label: string;
  /** At its end, after its words and lines: an icon (MainTabs': its state's, `.tab-mark`), its × over it as it's pointed at. */
  icon?: ReactNode;
  selected: boolean;
  onPick: () => void;
  onClose?: CloseAction;
  /** Its chat renamed (AgentTab's): double-clicked, its words a field of their own, in place. */
  onRename?: ((title: string) => void) | undefined;
  /** Its lines (AgentTab's): 8 after its words, before its state. */
  lines?: Lines | undefined;
}

/**
 * Picked when clicked, not when pressed (as a Radix tab is). Double-clicked, one that can be renamed (`onRename`) has its words
 * typed over in place, as a sidebar row's are (the user's call, Dec 26: "add double click on tab to rename"): its name picked,
 * Enter or a click away keeps what's typed, Escape leaves it as it was; its lines and state where they were. What's pressed in
 * its field is the field's alone: no tab picked, dragged or renamed again.
 */
export function TabItem({ value, label, icon, selected, onPick, onClose, onRename, lines, ...trigger }: TabItemProps) {
  const [renaming, setRenaming] = useState(false);
  // Clicked anywhere but its ×, the tab's picked, as its words are.
  const pick = (e: MouseEvent) => {
    if (!(e.target instanceof Element && e.target.closest(".main-tab-close"))) onPick();
  };
  return (
    <div {...trigger} className={clsx("main-tab-item", selected && "selected")} onAuxClick={(e) => e.button === 1 && onClose?.()}>
      {renaming && onRename ? (
        <span className="main-tab renaming" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <NameInput
            className="row-input main-tab-input"
            label="Name"
            value={label}
            onDone={(next) => {
              setRenaming(false);
              if (next) onRename(next);
            }}
          />
          {lines && <LineCounts className="main-tab-lines" lines={lines} />}
          {icon}
        </span>
      ) : (
        <Tabs.Trigger value={value} className="main-tab" data-view={value} onMouseDown={(e) => e.preventDefault()} onClick={onPick} onDoubleClick={onRename && (() => setRenaming(true))}>
          <span className="label">{label}</span>
          {lines && <LineCounts className="main-tab-lines" lines={lines} />}
          {/* Its state at its end, where its × shows as it's pointed at (the user's calls, Dec 24: "the status indicator dot should go
              on right side of tabs not left"; Dec 26, again), as a sidebar row's status is where its ⋯ shows. */}
          {icon}
        </Tabs.Trigger>
      )}
      {onClose && (
        <span className="main-tab-end" role="presentation" onClick={pick}>
          <TabClose kind="main" label={label} onClose={onClose} />
        </span>
      )}
    </div>
  );
}
