import clsx from "clsx";
import { LoaderCircle, Plus, Search, SearchCheck, SearchSlash, SearchX, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useRef, useState, type HTMLAttributes, type MouseEvent, type ReactNode, type Ref } from "react";
import type { AgentThread, Review } from "../shared/types";
import { LineCounts } from "./LineCounts";
import { RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { ActivityDot, InterruptedIcon } from "./stateIcons";
import { useShownTabInView, useTabScrollbar } from "./tabScrollbar";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";
import { TabClose } from "./ui/TabClose";

/** The boards' column's key (theirs, beside a box: it goes with the chat the box starts). */
export const NEW_TAB = "new";

export const agentKey = (thread: AgentThread) => `${thread.agent}:${thread.id}`;

/** The chat's mode, as its tab in the header shows it: a conversation (Chat), or a spec. */
type MainView = "chat" | "spec";

/** A Spec task's transcript is a local display choice. Never change its stored mode or its agents' views. */
export function useSpecTranscripts() {
  // Missing until first opened. Keep a visited pane mounted on return so it remembers scroll and pending answers.
  const [shown, setShown] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const menu = (id: string, pickMain: () => void): MenuEntry[] => [{
    label: shown.get(id) ? "Back to spec view" : "View hidden chat",
    run: () => {
      setShown((old) => new Map(old).set(id, !old.get(id)));
      pickMain();
    },
  }];
  return { shown, menu };
}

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
  menu?: MenuEntry[] | undefined;
  /** Its branch's lines since it left its base, committed or not (its Changes tab's All): at its end, while there are any. */
  lines?: Lines | undefined;
  /** As it's reached (pointed at, or by the keyboard): what picking it shows read (its column's changes: whenChangesRead). */
  read?: (() => void) | undefined;
}

type Lines = { added: number; removed: number };

export const agentTabValue = (key: string) => `agent:${key}`;

/**
 * A PR review's verdict (Running, a bot's Runs): a magnifier, checked once it passed the commit, crossed once it failed it,
 * turning while it reviews, slashed once it's canceled (a newer commit came).
 */
const VERDICTS: Record<Review["state"], [LucideIcon, string?]> = { none: [Search], running: [LoaderCircle], passed: [SearchCheck, "Passed"], failed: [SearchX, "Failed"], canceled: [SearchSlash, "Canceled"] };
export function reviewerIcon(review: Review | undefined) {
  const verdict = review?.state ?? "none";
  const [Icon, label] = VERDICTS[verdict];
  return <Icon size={14} className={clsx(verdict === "running" && "spin", "reviewer-icon")} data-verdict={verdict} aria-label={label} />;
}

/**
 * Across the chat's header: the chat's tab, for its mode (Main agent, whatever its mode, over a chat of the app's: `manager`);
 * over a task (docs/design.md, A task), its agents' tabs, then + for another (⌘T).
 */
export function MainTabs({ mode, view, manager = false, attention, menu, lines, read, onChange, onClose, agents = [], onAddAgent }: {
  mode: MainView;
  /** The chat's own lines (its branch's, AgentTab's), on its tab. */
  lines?: Lines | undefined;
  /** As its tab's reached (AgentTab's). */
  read?: (() => void) | undefined;
  /** The tab shown: the chat's, or an agent's (`agentTabValue`). */
  view: string;
  manager?: boolean;
  attention?: AgentTab["attention"];
  menu?: MenuEntry[] | undefined;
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
    { key: mode, value: mode, label: mode === "chat" && !manager ? "Chat" : "Main agent", attention, onPick: onChange, menu, lines, read, onClose },
    ...agents.map((agent) => ({ ...agent, value: agentTabValue(agent.key) })),
  ];
  return (
    <Tabs.Root className="main-tabs" value={view} activationMode="manual" onValueChange={(value) => tabs.find((t) => t.value === value)?.onPick()}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="Task chats" {...scrollbar.events}>
        {tabs.map(({ key, value, label, attention: pending, onPick, onClose, menu: entries, lines: counts, read: reach }) => {
          const icon = pending === "asking" ? <ActivityDot activity="asking" tab /> : tabs.length > 1 && pending === "interrupted" && <InterruptedIcon tab />;
          const tab = <TabItem key={key} value={value} label={label} icon={icon} selected={value === view} onPick={onPick} onClose={onClose} lines={counts} onPointerEnter={reach} onFocus={reach} />;
          return entries ? <RightClickMenu key={key} entries={entries}>{tab}</RightClickMenu> : tab;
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
  ref?: Ref<HTMLDivElement>;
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

/**
 * Picked as it's clicked, not as it's pressed (as a Radix tab is). In a right-click menu, it's its trigger: what that gives it
 * goes on its box. A bot's page's tabs are these too (BotPage).
 */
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
