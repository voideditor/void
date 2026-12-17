import clsx from "clsx";
import { Cloud, LoaderCircle, Plus, Search, SearchCheck, SearchSlash, SearchX, X, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useLayoutEffect, useRef, type HTMLAttributes, type MouseEvent, type ReactNode, type Ref } from "react";
import type { AgentThread, Review } from "../shared/types";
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
}

type Lines = { added: number; removed: number };

export const agentTabValue = (key: string) => `agent:${key}`;

/** A task's Past Reviews' tab (docs/design.md, Past Reviews). */
export const PAST_REVIEWS = "past-reviews";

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
 * over a task (docs/design.md, A task), its agents' tabs, then Past Reviews (with any: `onPastReviews`), then + for another (⌘T).
 */
export function MainTabs({ mode, view, manager = false, menu, lines, onChange, onClose, agents = [], onPastReviews, onAddAgent }: {
  mode: MainView;
  /** The chat's own lines (its branch's, AgentTab's), on its tab. */
  lines?: Lines | undefined;
  /** The tab shown: the chat's, an agent's (`agentTabValue`), or Past Reviews (PAST_REVIEWS). */
  view: string;
  manager?: boolean;
  menu?: MenuEntry[] | undefined;
  onChange: (view: MainView) => void;
  /** Its own tab's × (a task's Swarm Manager's: archive the task, asked first). */
  onClose?: (() => void) | undefined;
  agents?: AgentTab[] | undefined;
  onPastReviews?: (() => void) | undefined;
  onAddAgent?: (() => void) | undefined;
}) {
  const list = useRef<HTMLDivElement>(null);
  const scrollbar = useTabScrollbar(list);
  useShownTabInView(list, view);
  const tabs: (AgentTab & { value: string })[] = [
    { key: mode, value: mode, label: mode === "chat" && !manager ? "Chat" : "Swarm Manager", onPick: () => onChange(mode), menu, lines, ...(onClose && { onClose }) },
    ...agents.map((agent) => ({ ...agent, value: agentTabValue(agent.key) })),
    ...(onPastReviews ? [{ key: PAST_REVIEWS, value: PAST_REVIEWS, label: "Past Reviews", onPick: onPastReviews }] : []),
  ];
  return (
    <Tabs.Root className="main-tabs" value={view} activationMode="manual" onValueChange={(value) => tabs.find((t) => t.value === value)?.onPick()}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="The chat, as a spec or a conversation, its agents, or its past reviews" {...scrollbar.events}>
        {tabs.map(({ key, value, label, onPick, onClose, reviewer, menu: entries, lines: counts }) => {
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
  /** Its lines (AgentTab's): at its end, where its × is, which takes their place while it's pointed at. */
  lines?: Lines | undefined;
}

/**
 * A count in two figures at most, rounded, never cut short, so a tab's two fit side by side in its end: 7, 42; hundreds
 * .1k to .9k; 1k to 99k; .1M to .9M; 1M.
 */
export function few(n: number): string {
  if (n < 100) return String(n);
  if (n < 950) return `.${Math.round(n / 100)}k`;
  if (n < 99_500) return `${Math.round(n / 1000)}k`;
  if (n < 950_000) return `.${Math.round(n / 100_000)}M`;
  return `${Math.round(n / 1_000_000)}M`;
}

/**
 * Picked as it's clicked, not as it's pressed (as a Radix tab is). In a right-click menu, it's its trigger: what that gives it
 * goes on its box. A bot's page's tabs are these too (BotPage).
 */
/** How wide a tab's lines may be (CSS pixels): its ×'s slot, 2 of its margin, and its words' padding but 4 (28), never more. */
const LINES_ROOM = 28;

/**
 * Its lines fitted to the ×'s slot, never widening the tab, and as big as the room lets them be: in the font's own width
 * while they fit in it, else its condensed width, else (the rare few too long even so, +12k −12k) shrunk till they fit;
 * whatever's said (one alone too) in the middle of all the room. Measured as they change, before they're drawn.
 */
function useFitted(counts: { added: number; removed: number } | null) {
  const ref = useRef<HTMLSpanElement>(null);
  const [added, removed] = [counts?.added ?? 0, counts?.removed ?? 0];
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // As wide as they are unshrunk, to the fraction of a pixel.
    const width = () => el.getBoundingClientRect().width;
    el.style.setProperty("--fit", "1");
    el.style.setProperty("--wdth", "100");
    if (width() > LINES_ROOM) el.style.setProperty("--wdth", "60");
    el.style.setProperty("--fit", String(Math.min(1, LINES_ROOM / Math.max(1, width()))));
  }, [added, removed]);
  return ref;
}

export function TabItem({ value, label, icon, after, selected, onPick, onClose, lines, ...trigger }: TabItemProps) {
  // Its branch's lines, once it has some: no zero said (+4 alone, −3 alone).
  const counts = lines && lines.added + lines.removed > 0 ? lines : null;
  const fitted = useFitted(counts);
  const close = onClose && (
    <button type="button" className="main-tab-close" aria-label={`Close ${label}`} onClick={onClose}>
      <X size={12} />
    </button>
  );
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
      {/* Its lines, once it has some, in an end of their own, its × over them; with none, its × over the tab's end. */}
      {counts ? (
        <span className="main-tab-end" role="presentation" onClick={pick}>
          <span ref={fitted} className="main-tab-lines" role="img" aria-label={`${counts.added} lines added, ${counts.removed} removed`}>
            {counts.added > 0 && <span className="added">+{few(counts.added)}</span>}
            {counts.removed > 0 && <span className="removed">−{few(counts.removed)}</span>}
          </span>
          {close}
        </span>
      ) : (
        close
      )}
    </div>
  );
}
