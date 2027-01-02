import { closestCenter, DndContext, DragOverlay, PointerSensor, pointerWithin, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from "@dnd-kit/core";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { FileDiff, Files, GitPullRequest, Globe, Layers, MessageSquare, Plus, SquareTerminal, Workflow, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { readAhead } from "./chatMessages";
import { useBrowserState } from "./queries";
import type { SideActions } from "./shellActions";
import { moveTab, openNew, placeOf, shownTabs, tabsOf, type Half, type Panes, type Place, type SideTab } from "./sideTabs";
import { ariaKeys, NEW_SIDE_TAB_KEYS } from "./sideKeys";
import { DRAG, dropClick } from "./sortableTabs";
import { useShownTabInView, useTabScrollbar } from "./tabScrollbar";
import { focusSide } from "./sideFocus";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";
import { TabClose } from "./ui/TabClose";

/** The kinds a new tab can become as they are; Running and a side chat are made otherwise. */
export type Kind = Exclude<SideTab["kind"], "new" | "chat" | "running">;

/** Each kind's name and icon, as its tab and its choice in a new tab have them. */
export const NAMES: Record<Kind, { label: string; icon: LucideIcon }> = {
  changes: { label: "Changes", icon: FileDiff },
  files: { label: "Files", icon: Files },
  browser: { label: "Browser", icon: Globe },
  pr: { label: "PR", icon: GitPullRequest },
  ci: { label: "CI", icon: Workflow },
  terminal: { label: "Terminal", icon: SquareTerminal },
};

type TabName = { label: string; icon?: LucideIcon };

/** A tab's name and icon: a browser tab's by its page's title (or host), the rest's (plainTabName). */
function useTabName(tab: SideTab, chats: readonly string[]): TabName {
  const page = useBrowserState(tab.kind === "browser" ? tab.id : null);
  if (tab.kind === "browser") return { label: page?.title.trim() || hostOf(page?.url ?? "about:blank") || "Browser", icon: Globe };
  return plainTabName(tab, chats);
}

/** A new tab's, Running's, a side chat's by its place among them, a pull request's by its number, and each kind's own. */
function plainTabName(tab: Exclude<SideTab, { kind: "browser" }>, chats: readonly string[]): TabName {
  if (tab.kind === "new") return { label: "New tab" };
  if (tab.kind === "running") return { label: "Background", icon: Layers };
  if (tab.kind === "chat") return { label: `Side Chat ${chats.indexOf(tab.id) + 1}`, icon: MessageSquare };
  // "PR 12", no "#": a tab's name, as every tab's is, plain words.
  if (tab.kind === "pr" && tab.url) return { label: `PR ${/\/pull\/(\d+)/.exec(tab.url)?.[1] ?? ""}`, icon: GitPullRequest };
  return NAMES[tab.kind];
}

const hostOf = (url: string) => (url === "about:blank" ? "" : URL.parse(url)?.host || url);

/** What a tab's being dragged over (a tab's key, a bar's `bar:` or a half's `zone:`), and whether one's being dragged. */
const Dragging = createContext<{ over: string | null; on: boolean }>({ over: null, on: false });

/** Whether a tab's being dragged: a page in a browser tab hides meanwhile, as it'd take the pointer from the drag. */
export const useDragging = () => useContext(Dragging).on;

const isPlace = (value: unknown): value is Place => value === "top" || value === "low";

/** What a tab's dragged over: in a bar, its tab nearest the pointer (past its last, or none, the bar's end); else the half of the column it's over. */
const collide: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  const bar = within.find((c) => String(c.id).startsWith("bar:"));
  if (!bar) return within.filter((c) => String(c.id).startsWith("zone:"));
  const place = String(bar.id).slice(4);
  const tabs = args.droppableContainers.filter((c) => c.data.current?.["tab"] === true && c.data.current["place"] === place);
  const end = Math.max(0, ...tabs.map((c) => args.droppableRects.get(c.id)?.right ?? 0));
  if (tabs.length === 0 || (args.pointerCoordinates?.x ?? 0) > end) return [bar];
  return closestCenter({ ...args, droppableContainers: tabs }).slice(0, 1);
};

/** A half's tabs, by where it is. */
const halfOf = (panes: Panes, place: Place): Half => (place === "low" && panes.low ? panes.low : panes);

/**
 * Where a tab let go of goes: on a tab of its own half, that one's place (it slid aside); of the other half, before it; on
 * a bar past its tabs, or on the other half's body, that half's end (the column's bottom half, not split: a half of its own).
 */
function dropped(panes: Panes, key: string, at: string): Panes {
  const [kind, place] = at.split(":");
  // On its own half's body, it stays where it is.
  if (kind === "zone" && place === placeOf(panes, key)) return panes;
  if ((kind === "bar" || kind === "zone") && isPlace(place)) return moveTab(panes, key, place, null);
  const to = placeOf(panes, at);
  const side = halfOf(panes, to).side;
  const from = side.findIndex((t) => t.key === key);
  const over = side.findIndex((t) => t.key === at);
  return moveTab(panes, key, to, from >= 0 && from < over ? (side[over + 1]?.key ?? null) : at);
}

/**
 * The column's tabs dragged (docs/design.md, The side column): along a bar, between its halves' bars, or down to its bottom,
 * which splits it in two, one over the other (the only split there is), and back up, which makes it one again. What's
 * dragged follows the pointer (a tab's look); the half it'd go to is lit.
 */
export function SideDrag({ panes, chats, actions, children }: { panes: Panes; chats: readonly string[]; actions: SideActions; children: ReactNode }) {
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  const [active, setActive] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const dragged = active === null ? undefined : tabsOf(panes).find((t) => t.key === active);
  const done = () => {
    dropClick();
    setActive(null);
    setOver(null);
  };
  const end = ({ active: tab, over: at }: DragEndEvent) => {
    done();
    if (at) actions.update((p) => dropped(p, String(tab.id), String(at.id)));
  };
  return (
    <DndContext sensors={sensors} collisionDetection={collide} onDragStart={({ active: tab }) => setActive(String(tab.id))} onDragOver={({ over: at }) => setOver(at ? String(at.id) : null)} onDragEnd={end} onDragCancel={done}>
      <Dragging.Provider value={{ over, on: active !== null }}>{children}</Dragging.Provider>
      <DragOverlay dropAnimation={null}>{dragged && <TabLook tab={dragged} chats={chats} shown={shownTabs(panes).includes(dragged)} />}</DragOverlay>
    </DndContext>
  );
}

/** A half's body (split), or the column's bottom half (not split), as where a dragged tab goes: lit while one's over it. */
export function DropZone({ place, below = false }: { place: Place; below?: boolean }) {
  const id = `zone:${place}`;
  const { setNodeRef } = useDroppable({ id });
  const { over } = useContext(Dragging);
  return <div ref={setNodeRef} className={clsx("side-drop", below && "below")} data-over={over === id || undefined} aria-hidden />;
}

/** A half's tabs, each with an ×, dragged; a + for a new one in that half; then (the top half's) the header's buttons. */
export function SideTabs({ panes, place, chats, actions, toggles }: { panes: Panes; place: Place; chats: readonly string[]; actions: SideActions; toggles?: ReactNode }) {
  const half = halfOf(panes, place);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(".side-tab.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [half.shown]);
  const scrollbar = useTabScrollbar(list);
  useShownTabInView(list, half.shown);
  const { setNodeRef } = useDroppable({ id: `bar:${place}`, data: { place } });
  // While a tab's dragged, none under the pointer looks pointed at (panels.css).
  const dragging = useDragging();
  return (
    <Tabs.Root ref={setNodeRef} className="bar side-tabs" data-place={place} data-dragging={dragging || undefined} value={half.shown ?? ""} activationMode="manual" onValueChange={actions.show}>
      <Tabs.List ref={list} className="side-tab-list" aria-label={place === "low" ? "Side panel tabs below" : "Side panel tabs"} {...scrollbar.events}>
        <SortableContext items={half.side.map((tab) => tab.key)} strategy={horizontalListSortingStrategy}>
          {half.side.map((tab) => (
            <SideTabItem key={tab.key} tab={tab} place={place} chats={chats} selected={tab.key === half.shown} onClose={() => actions.close(tab.key)} />
          ))}
        </SortableContext>
      </Tabs.List>
      {scrollbar.bar}
      {/* Its tooltip and keys as the chat's + has its own (the user's call, Dec 31: "it doesn't have a tooltip ... it should be ... Option, Command, T"). */}
      <Tip label={<>New tab<Keys keys={NEW_SIDE_TAB_KEYS} className="tip-keys" /></>} side="bottom">
        <button type="button" className="icon-button small tab-add" aria-label="New tab" aria-keyshortcuts={ariaKeys(NEW_SIDE_TAB_KEYS)} onClick={() => actions.update((p) => openNew(p, place))}>
          <Plus size={14} />
        </button>
      </Tip>
      {toggles}
    </Tabs.Root>
  );
}

/** A tab in a half, dragged by any of it, with an × that closes the column when this is its last tab. */
function SideTabItem({ tab, place, chats, selected, onClose }: { tab: SideTab; place: Place; chats: readonly string[]; selected: boolean; onClose: () => void }) {
  const { label, icon: Icon } = useTabName(tab, chats);
  const { setNodeRef, transform, transition, listeners, isDragging } = useSortable({ id: tab.key, data: { place, tab: true } });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={clsx("side-tab", selected && "selected", isDragging && "dragging")}
      data-side-tab={tab.kind}
      data-key={tab.key}
      {...listeners}
      onAuxClick={(e) => e.button === 1 && onClose()}
      // A side chat's messages read as its tab's reached: picked, it shows whole at once.
      {...(tab.kind === "chat" && { onPointerEnter: () => readAhead(tab.id), onFocus: () => readAhead(tab.id) })}
    >
      <Tabs.Trigger value={tab.key} className="side-tab-main" onClick={focusSide}>
        {Icon && <Icon size={13} />}
        <span className="label">{label}</span>
      </Tabs.Trigger>
      <TabClose kind="side" label={label} onClose={onClose} />
    </div>
  );
}

/** What follows the pointer as a tab's dragged: the tab as it sits in its bar (picked out if it's the one shown), outlined. */
function TabLook({ tab, chats, shown }: { tab: SideTab; chats: readonly string[]; shown: boolean }) {
  const { label, icon: Icon } = useTabName(tab, chats);
  return (
    <div className={clsx("side-tab side-tab-look", shown && "selected")}>
      <span className="side-tab-main">
        {Icon && <Icon size={13} />}
        <span className="label">{label}</span>
      </span>
    </div>
  );
}
