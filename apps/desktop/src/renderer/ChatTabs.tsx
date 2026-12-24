import clsx from "clsx";
import { Plus, Search, SearchCheck, SearchSlash, SearchX, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useRef, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import type { AgentThread, Review } from "../shared/types";
import { LineCounts } from "./LineCounts";
import { ActivityDot, IconIn, InterruptedIcon } from "./stateIcons";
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
  attention?: "asking" | "interrupted" | undefined;
  onPick: () => void;
  /** Only the owner can close an agent on a shared task. */
  onClose?: CloseAction;
  /** Its worktree's lines since it was made, committed or not (its Changes tab's All changes): at its end, while there are any. */
  lines?: Lines | undefined;
  /** As it's reached (pointed at, or by the keyboard): what picking it shows read (its chat's messages: readAhead). */
  read?: (() => void) | undefined;
}

type Lines = { added: number; removed: number };

export const agentTabValue = (key: string) => `agent:${key}`;

/**
 * A PR review's verdict (Running, a bot's Runs): a magnifier, checked once it passed the commit, crossed once it failed it,
 * slashed once it's canceled (a newer commit came); while it reviews, the at-work dot a session's row has, in an icon's room
 * (the user's call, Dec 22: "can we use the same pulsing loader for in-progress items that we use in the left sidebar").
 * Its place (IconIn) says which, and its words: where its row stays as it ends (a bot's Runs), its verdict in the dot's place at once.
 */
const VERDICTS: Record<Exclude<Review["state"], "running">, [LucideIcon, string?]> = { none: [Search], passed: [SearchCheck, "Passed"], failed: [SearchX, "Failed"], canceled: [SearchSlash, "Canceled"] };
export function reviewerIcon(review: Review | undefined) {
  const verdict = review?.state ?? "none";
  if (verdict === "running") return <IconIn className="reviewer-icon state-icon" data-verdict={verdict} shows={verdict} icon={<ActivityDot activity="running" />} />;
  const [Icon, label] = VERDICTS[verdict];
  return <IconIn className="reviewer-icon state-icon" data-verdict={verdict} role={label ? "img" : undefined} aria-label={label} shows={verdict} icon={<Icon size={14} aria-hidden />} />;
}

/**
 * Across the chat's header: the chat's tab (Main agent for a task), its agents' tabs, then + for another (⌘T).
 */
export function MainTabs({ view, manager = false, attention, lines, read, onChange, onClose, agents = [], onAddAgent }: {
  /** The chat's own lines (its branch's, AgentTab's), on its tab. */
  lines?: Lines | undefined;
  /** As its tab's reached (AgentTab's). */
  read?: (() => void) | undefined;
  /** The tab shown: the chat's, or an agent's (`agentTabValue`). */
  view: string;
  manager?: boolean;
  attention?: AgentTab["attention"];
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
    { key: "chat", value: "chat", label: manager ? "Main agent" : "Chat", attention, onPick: onChange, lines, read, onClose },
    ...agents.map((agent) => ({ ...agent, value: agentTabValue(agent.key) })),
  ];
  return (
    <Tabs.Root className="main-tabs" value={view} activationMode="manual" onValueChange={(value) => tabs.find((t) => t.value === value)?.onPick()}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="Task chats" {...scrollbar.events}>
        {tabs.map(({ key, value, label, attention: pending, onPick, onClose, lines: counts, read: reach }) => {
          // Its state's room there with none in it too, so one coming or going glides in and out (.tab-mark).
          const mark = pending === "asking" || (tabs.length > 1 && pending === "interrupted") ? pending : undefined;
          const icon = <IconIn className="tab-mark" shows={mark ?? ""} icon={mark === "asking" ? <ActivityDot activity="asking" /> : mark && <InterruptedIcon />} />;
          return <TabItem key={key} value={value} label={label} icon={icon} selected={value === view} onPick={onPick} onClose={onClose} lines={counts} onPointerEnter={reach} onFocus={reach} />;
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

interface TabItemProps extends HTMLAttributes<HTMLDivElement> {
  value: string;
  label: string;
  /** Before its words: an icon (MainTabs': its state's, `.tab-mark`). */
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
