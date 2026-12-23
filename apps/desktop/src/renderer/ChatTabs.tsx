import clsx from "clsx";
import { Plus, Search, SearchCheck, SearchSlash, SearchX, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useMemo, useRef, type HTMLAttributes, type MouseEvent, type ReactNode, type RefObject } from "react";
import type { AgentThread, Review } from "../shared/types";
import { LineCounts } from "./LineCounts";
import { dragFrom, tabBarTarget, useDropSpot, useDropTarget, type Dragged, type DropTarget } from "./sessionDrag";
import type { ChatState } from "./sessionState";
import { ActivityDot, InterruptedIcon } from "./stateIcons";
import { useShownTabInView, useTabScrollbar } from "./tabScrollbar";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";
import { TabClose } from "./ui/TabClose";

/** The boards' column's key (theirs, beside a box: it goes with the chat the box starts). */
export const NEW_TAB = "new";

export const agentKey = (thread: AgentThread) => `${thread.agent}:${thread.id}`;

/** Omit the × on tabs without a close action. Pass null for a disabled × on hover. */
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
  /** Its branch's lines since it left its base, committed or not (its Changes tab's All): at its end, while there are any. */
  lines?: Lines | undefined;
  /** As it's reached (pointed at, or by the keyboard): what picking it shows read (its column's changes: whenChangesRead). */
  read?: (() => void) | undefined;
  /**
   * Dragged (sessionDrag.tsx): along its bar, its place among its tabs; out to the sidebar, a session of its own; onto another
   * session, that one's tab. The session's own tab's, the whole session's. None on one that isn't yours.
   */
  drag?: Dragged | null | undefined;
}

type Lines = { added: number; removed: number };

export const agentTabValue = (key: string) => `agent:${key}`;

/**
 * A PR review's verdict (Running, a bot's Runs): a magnifier, checked once it passed the commit, crossed once it failed it,
 * slashed once it's canceled (a newer commit came); while it reviews, the at-work dot a session's row has, in an icon's room
 * (the user's call, Dec 22: "can we use the same pulsing loader for in-progress items that we use in the left sidebar").
 */
const VERDICTS: Record<Exclude<Review["state"], "running">, [LucideIcon, string?]> = { none: [Search], passed: [SearchCheck, "Passed"], failed: [SearchX, "Failed"], canceled: [SearchSlash, "Canceled"] };
export function reviewerIcon(review: Review | undefined) {
  const verdict = review?.state ?? "none";
  if (verdict === "running") {
    return (
      <span className="reviewer-icon state-icon" data-verdict={verdict}>
        <ActivityDot activity="running" />
      </span>
    );
  }
  const [Icon, label] = VERDICTS[verdict];
  return <Icon size={14} className="reviewer-icon" data-verdict={verdict} aria-label={label} />;
}

/**
 * Across the chat's header: the session's own tab, first, named as the session is (`label`), then its other tabs, each named
 * as its chat is, then + for another (⌘T).
 */
export function MainTabs({ view, label, state, lines, read, onChange, onClose, agents = [], onAddAgent, into, drag }: {
  /**
   * The session shown, its own chat's, yours: another session dropped on the bar merges into it, another's tab joins it, one
   * of its tabs goes where it's let go among them (sessionDrag.tsx).
   */
  into?: { session: string; projectId: string | null } | undefined;
  /** The session's own tab dragged: the whole session (its row's drag). */
  drag?: Dragged | null | undefined;
  /** The session's own tab's name: its title, as its row has it. */
  label: string;
  /** The chat's own lines (its branch's, AgentTab's), on its tab. */
  lines?: Lines | undefined;
  /** As its tab's reached (AgentTab's). */
  read?: (() => void) | undefined;
  /** The tab shown: the chat's, or an agent's (`agentTabValue`). */
  view: string;
  state?: AgentTab["state"];
  onChange: () => void;
  /** The owner can replace the Main agent after confirming. */
  onClose?: CloseAction;
  agents?: AgentTab[] | undefined;
  onAddAgent?: (() => void) | undefined;
}) {
  const list = useRef<HTMLDivElement>(null);
  const scrollbar = useTabScrollbar(list);
  useShownTabInView(list, view);
  const tabs: (AgentTab & { value: string })[] = [
    { key: "chat", value: "chat", label, state, onPick: onChange, lines, read, onClose, drag },
    ...agents.map((agent) => ({ ...agent, value: agentTabValue(agent.key) })),
  ];
  const drop = useDropTarget("tabs", useTabBar(into, agents, list));
  const spot = useDropSpot("tabs");
  return (
    <Tabs.Root className="main-tabs" value={view} activationMode="manual" onValueChange={(value) => tabs.find((t) => t.value === value)?.onPick()} {...drop}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="Task chats" {...scrollbar.events}>
        {tabs.map(({ key, value, label, state: doing, onPick, onClose, lines: counts, read: reach, drag: dragged }, i) => {
          const icon = tabIcon(doing);
          // Its place's name (the session's own, then 1 on), for the checks that pick a tab by its place: never shown.
          const place = i === 0 ? "Main agent" : `Agent ${i}`;
          return <TabItem key={key} value={value} label={label} icon={icon} selected={value === view} onPick={onPick} onClose={onClose} lines={counts} onPointerEnter={reach} onFocus={reach} data-place={place} data-insert={insertAt(spot, i, tabs.length)} {...dragFrom(dragged ? { ...dragged, icon } : null)} />;
        })}
        {onAddAgent && (
          <Tip label={<>New agent<Keys keys="⌘T" className="tip-keys" /></>} side="bottom">
            <button type="button" className="icon-button small main-tab-add" aria-label="New agent" onClick={onAddAgent}><Plus size={14} /></button>
          </Tip>
        )}
      </Tabs.List>
      {scrollbar.bar}
    </Tabs.Root>
  );
}

/** Where a tab dragged along the bar would go, as the `i`th of `count` tabs shows it: a line before it, or after the last. */
function insertAt(spot: number | null, i: number, count: number): "before" | "after" | undefined {
  if (spot === i) return "before";
  return spot === count && i === count - 1 ? "after" : undefined;
}

/**
 * The bar as a place a drag ends (sessionDrag.tsx tabBarTarget): the session shown's, yours (`into`), its tabs after its own
 * in their order (`agents`' chats), as the bar draws them (`list`'s).
 */
function useTabBar(into: { session: string; projectId: string | null } | undefined, agents: readonly AgentTab[], list: RefObject<HTMLDivElement | null>): DropTarget | null {
  const { session, projectId = null } = into ?? {};
  const order = agents.flatMap((a) => (a.drag ? [a.drag.id] : []));
  const key = order.join(",");
  return useMemo(
    () => (session ? tabBarTarget(session, projectId, { order: key ? key.split(",") : [], tabs: () => [...(list.current?.querySelectorAll(".main-tab-item") ?? [])] }) : null),
    [session, projectId, key, list],
  );
}

/**
 * A tab's icon, before its words, for what its agent's doing (docs/design.md, A task): its status, as its row in the sidebar
 * has it (the user's call, Dec 22: "the state should be reflected in the tab too"): asking you, the orange dot
 * (`ActivityDot`); cut off by a quit, Interrupted; at work, Beacon; new to you, the blue dot; else none.
 */
function tabIcon(state: AgentTab["state"]): ReactNode {
  // Its room kept with none in it, as a sidebar row's mark's is: a status coming or going never moves the tab, or those after it.
  return <span className="tab-mark">{state === "interrupted" ? <InterruptedIcon tab /> : <ActivityDot activity={state ?? null} tab />}</span>;
}

interface TabItemProps extends HTMLAttributes<HTMLDivElement> {
  value: string;
  label: string;
  /** Before its words: an icon (`.tab-icon`). */
  icon?: ReactNode;
  selected: boolean;
  onPick: () => void;
  onClose?: CloseAction;
  /** Its lines (AgentTab's): at its end, where its × is, which takes their place while it's pointed at. */
  lines?: Lines | undefined;
}

/** Picked when clicked, not when pressed (as a Radix tab is). A bot's page's tabs are these too (BotPage). */
export function TabItem({ value, label, icon, selected, onPick, onClose, lines, ...trigger }: TabItemProps) {
  // Clicked anywhere but its ×, the tab's picked, as its words are.
  const pick = (e: MouseEvent) => {
    if (!(e.target instanceof Element && e.target.closest(".main-tab-close"))) onPick();
  };
  return (
    <div {...trigger} className={clsx("main-tab-item", selected && "selected")} onAuxClick={(e) => e.button === 1 && onClose?.()}>
      <Tabs.Trigger value={value} className="main-tab" data-view={value} onMouseDown={(e) => e.preventDefault()} onClick={onPick}>
        {icon}
        <span className="label">{label}</span>
      </Tabs.Trigger>
      {(onClose !== undefined || lines) && (
        <span className="main-tab-end" role="presentation" onClick={pick}>
          {lines && <LineCounts className="main-tab-lines" lines={lines} />}
          {onClose !== undefined && <TabClose kind="main" label={label} onClose={onClose} />}
        </span>
      )}
    </div>
  );
}
