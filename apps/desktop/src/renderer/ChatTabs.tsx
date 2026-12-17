import clsx from "clsx";
import { Cloud, LoaderCircle, Plus, Search, SearchCheck, SearchSlash, SearchX, X, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useRef, type HTMLAttributes, type MouseEvent, type ReactNode, type Ref } from "react";
import type { AgentThread, Review } from "../shared/types";
import { compact } from "./LineCounts";
import { RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { useShownTabInView, useTabScrollbar } from "./tabScrollbar";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";

/** The boards' column's key (theirs, beside a box: it goes with the chat the box starts). */
export const NEW_TAB = "new";

export const agentKey = (thread: AgentThread) => `${thread.agent}:${thread.id}`;

/** The chat's mode, as its tab in the header shows it: a conversation (Chat), or a spec. */
type MainView = "chat" | "spec";

/** A task's agent, as its tab in the task's header: picked, it shows the agent's chat; its × deletes its branch, asking first. */
export interface AgentTab {
  /** Its branch's worktree. */
  key: string;
  label: string;
  onPick: () => void;
  /** None on someone else's task, which is only read. */
  onClose?: (() => void) | undefined;
  /** A reviewer's: its last verdict, and whether it reviews every pull request in the cloud too. */
  reviewer?: { review?: Review | undefined; cloud: boolean } | undefined;
  menu?: MenuEntry[] | undefined;
  /** Its branch's lines since it left its base, committed or not (its Changes tab's All): at its end, while there are any. */
  lines?: Lines | undefined;
  /** As it's reached (pointed at, or by the keyboard): what picking it shows read (its column's changes: whenChangesRead). */
  read?: (() => void) | undefined;
}

type Lines = { added: number; removed: number };

export const agentTabValue = (key: string) => `agent:${key}`;

/**
 * A reviewer's icon (docs/design.md, A task; a PR review's too): a magnifier, checked once it passed the work, crossed once it
 * failed it, turning while it reviews; a PR review's slashed once it's canceled (a newer commit came).
 */
const VERDICTS: Record<Review["state"], [LucideIcon, string?]> = { none: [Search], running: [LoaderCircle], passed: [SearchCheck, "Passed"], failed: [SearchX, "Failed"], canceled: [SearchSlash, "Canceled"] };
export function reviewerIcon(review: Review | undefined) {
  const verdict = review?.state ?? "none";
  const [Icon, label] = VERDICTS[verdict];
  return <Icon size={14} className={clsx(verdict === "running" && "spin", "reviewer-icon")} data-verdict={verdict} aria-label={label} />;
}

/**
 * Across the chat's header: the chat's tab, for its mode (Swarm Manager, whatever its mode, over a chat of the app's: `manager`);
 * over a task (docs/design.md, A task), its agents' tabs, then + for another (⌘T).
 */
export function MainTabs({ mode, view, manager = false, menu, lines, read, onChange, onClose, agents = [], onAddAgent }: {
  mode: MainView;
  /** The chat's own lines (its branch's, AgentTab's), on its tab. */
  lines?: Lines | undefined;
  /** As its tab's reached (AgentTab's). */
  read?: (() => void) | undefined;
  /** The tab shown: the chat's, or an agent's (`agentTabValue`). */
  view: string;
  manager?: boolean;
  menu?: MenuEntry[] | undefined;
  onChange: (view: MainView) => void;
  /** Its own tab's × (a task's Swarm Manager's: archive the task, asked first). */
  onClose?: (() => void) | undefined;
  agents?: AgentTab[] | undefined;
  onAddAgent?: (() => void) | undefined;
}) {
  const list = useRef<HTMLDivElement>(null);
  const scrollbar = useTabScrollbar(list);
  useShownTabInView(list, view);
  const tabs: (AgentTab & { value: string })[] = [
    { key: mode, value: mode, label: mode === "chat" && !manager ? "Chat" : "Swarm Manager", onPick: () => onChange(mode), menu, lines, read, ...(onClose && { onClose }) },
    ...agents.map((agent) => ({ ...agent, value: agentTabValue(agent.key) })),
  ];
  return (
    <Tabs.Root className="main-tabs" value={view} activationMode="manual" onValueChange={(value) => tabs.find((t) => t.value === value)?.onPick()}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="The chat, as a spec or a conversation, or its agents" {...scrollbar.events}>
        {tabs.map(({ key, value, label, onPick, onClose, reviewer, menu: entries, lines: counts, read: reach }) => {
          const tab = (
            <TabItem
              key={key}
              value={value}
              label={label}
              icon={reviewer && reviewerIcon(reviewer.review)}
              after={reviewer?.cloud && <Cloud size={12} className="reviewer-cloud" aria-label="Reviews every PR" />}
              selected={value === view}
              onPick={onPick}
              onClose={onClose}
              lines={counts}
              onPointerEnter={reach}
              onFocus={reach}
            />
          );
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
  /** Before its words (a reviewer's magnifier), and after them (its cloud). */
  icon?: ReactNode;
  after?: ReactNode;
  selected: boolean;
  onPick: () => void;
  onClose?: (() => void) | undefined;
  /** The close button overlays the end of these counts on hover or keyboard focus. */
  lines?: Lines | undefined;
}

/**
 * Picked as it's clicked, not as it's pressed (as a Radix tab is). In a right-click menu, it's its trigger: what that gives it
 * goes on its box. A bot's page's tabs are these too (BotPage).
 */
export function TabItem({ value, label, icon, after, selected, onPick, onClose, lines, ...trigger }: TabItemProps) {
  // Its branch's lines, once it has some: no zero said (+4 alone, −3 alone).
  const counts = lines && lines.added + lines.removed > 0 ? lines : null;
  // Clicked anywhere but its ×, the tab's picked, as its words are.
  const pick = (e: MouseEvent) => {
    if (!(e.target instanceof Element && e.target.closest(".main-tab-close"))) onPick();
  };
  return (
    <div {...trigger} className={clsx("main-tab-item", selected && "selected")} onAuxClick={(e) => e.button === 1 && onClose?.()}>
      <Tabs.Trigger value={value} className="main-tab" data-view={value} onMouseDown={(e) => e.preventDefault()} onClick={onPick}>
        {icon}
        <span className="label">{label}</span>
        {after}
      </Tabs.Trigger>
      {(onClose || counts) && (
        <span className="main-tab-end" role="presentation" onClick={pick}>
          {counts && (
            <span className="main-tab-lines" role="img" aria-label={`${counts.added} lines added, ${counts.removed} removed`}>
              {counts.added > 0 && <span className="added">+{compact.format(counts.added)}</span>}
              {counts.removed > 0 && <span className="removed">−{compact.format(counts.removed)}</span>}
            </span>
          )}
          {onClose && <button type="button" className="main-tab-close" aria-label={`Close ${label}`} onClick={onClose}><X size={12} /></button>}
        </span>
      )}
    </div>
  );
}
