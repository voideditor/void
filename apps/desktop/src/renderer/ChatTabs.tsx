import clsx from "clsx";
import { Plus, Search, SearchCheck, SearchSlash, SearchX, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useMemo, useRef, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import type { AgentThread, Review } from "../shared/types";
import { LineCounts } from "./LineCounts";
import { dragFrom, tabBarTarget, useDropTarget, type Dragged } from "./sessionDrag";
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
  /** Dragged out to the sidebar, a session of its own; onto another session's row, that one's tab (sessionDrag.tsx): one that can leave. */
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
export function MainTabs({ view, label, state, lines, read, onChange, onClose, agents = [], onAddAgent, into }: {
  /** The session shown, its own chat's: another session of its project dropped on the bar joins it (sessionDrag.tsx). */
  into?: { session: string; projectId: string | null } | undefined;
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
    { key: "chat", value: "chat", label, state, onPick: onChange, lines, read, onClose },
    ...agents.map((agent) => ({ ...agent, value: agentTabValue(agent.key) })),
  ];
  const { session, projectId } = into ?? {};
  const target = useMemo(() => (session ? tabBarTarget(session, projectId ?? null) : null), [session, projectId]);
  const drop = useDropTarget("tabs", target);
  return (
    <Tabs.Root className="main-tabs" value={view} activationMode="manual" onValueChange={(value) => tabs.find((t) => t.value === value)?.onPick()} {...drop}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="Task chats" {...scrollbar.events}>
        {tabs.map(({ key, value, label, state: doing, onPick, onClose, lines: counts, read: reach, drag }) => {
          const icon = tabIcon(doing);
          return <TabItem key={key} value={value} label={label} icon={icon} selected={value === view} onPick={onPick} onClose={onClose} lines={counts} onPointerEnter={reach} onFocus={reach} {...dragFrom(drag ? { ...drag, icon } : null)} />;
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

/**
 * A tab's icon, before its words, for what its agent's doing (docs/design.md, A task): its status, as its row in the sidebar
 * has it (the user's call, Dec 22: "the state should be reflected in the tab too"): asking you, the orange dot
 * (`ActivityDot`); cut off by a quit, Interrupted; at work, Beacon; new to you, the blue dot; else none.
 */
function tabIcon(state: AgentTab["state"]): ReactNode {
  if (!state) return null;
  return state === "interrupted" ? <InterruptedIcon tab /> : <ActivityDot activity={state} tab />;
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
