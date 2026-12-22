import { closestCenter, DndContext, DragOverlay, MeasuringStrategy, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { generateNKeysBetween } from "fractional-indexing";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "./api";
import { updateState } from "./queries";
import { DRAG, dropClick } from "./sortableTabs";
import { showError } from "./ui/ErrorPopups";

/**
 * A board's task as far as its order goes: its key (its chat's id, or a shared task's), when it was made or started (`since`,
 * never what happens to it after), its rank.
 */
interface Ordered {
  key: string;
  since: number;
  rank: string | null;
}

/**
 * The board's order: those not dragged yet first, newest first by when they were made or started (where a new task shows;
 * each keeps its place as it changes, a reply, a question or its status, only its icon telling); then the dragged, by rank.
 */
export function byOrder(a: Ordered, b: Ordered): number {
  if (a.rank === null && b.rank === null) return b.since - a.since;
  if (a.rank === null) return -1;
  if (b.rank === null) return 1;
  return a.rank < b.rank ? -1 : Number(a.rank > b.rank);
}

/** Where a drag moves along: its group's list. */
const ALONG = [restrictToVerticalAxis, restrictToParentElement];
/** Where the rows are, measured as they're dragged over too: picked ones fold away as a drag starts, and the rest close up. */
const MEASURE = { droppable: { strategy: MeasuringStrategy.Always } };

const none: { selected: ReadonlySet<string>; anchor: string | null } = { selected: new Set(), anchor: null };

/**
 * What drags a task's row: its row, which `drag` makes the handle. Not dnd-kit's attributes: the row has its own role, and
 * their aria-disabled, while it's renamed, would disable the name typed in it.
 */
export type Drag = Pick<ReturnType<typeof useSortable>, "listeners" | "setActivatorNodeRef">;

/**
 * A task's row, dragged by itself: while it is (its copy goes with the pointer, over the board: DragRow), its room kept
 * where it'll land, nothing in it.
 */
function SortableTask({ id, disabled, children }: { id: string; disabled: boolean; children: (drag: Drag) => ReactNode }) {
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  return (
    <div ref={setNodeRef} className={clsx("task-drag", isDragging && "moving")} style={{ transform: CSS.Translate.toString(transform), transition }}>
      {children({ listeners, setActivatorNodeRef })}
    </div>
  );
}

/** Their new places, here and (shared ones) for the team: shown at once. */
function save(ranks: { id: string; rank: string }[]) {
  const of = new Map(ranks.map((r) => [r.id, r.rank]));
  const ranked = <T extends { id: string }>(item: T): T => {
    const rank = of.get(item.id);
    return rank ? { ...item, rank } : item;
  };
  void updateState(
    () => api.setTaskRanks(ranks),
    (s) => ({ ...s, threads: s.threads.map(ranked), remoteTasks: s.remoteTasks.map(ranked) }),
  ).catch((err: unknown) => showError("Couldn’t save the order", err));
}

/**
 * Drag one task, or those picked with ⌘ (one more, or one less) or ⇧ (all from the last picked) in its creator's group.
 * Esc, or a click on the board, lets them go.
 */
export function useBoardOrder() {
  const [{ selected, anchor }, setSelection] = useState(none);
  const [dragging, setDragging] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  useEffect(() => {
    if (selected.size === 0) return;
    const letGo = (e: KeyboardEvent) => e.key === "Escape" && setSelection(none);
    window.addEventListener("keydown", letGo);
    return () => window.removeEventListener("keydown", letGo);
  }, [selected]);

  /** A row clicked with ⌘ or ⇧: picked (true); else nothing's picked any more (and it opens). */
  const pick = (inGroup: Ordered[], key: string, e: MouseEvent): boolean => {
    const keys = inGroup.map((r) => r.key);
    const from = anchor === null ? -1 : keys.indexOf(anchor);
    if (e.metaKey || e.ctrlKey) {
      const next = new Set(from === -1 ? [] : selected);
      if (next.delete(key)) {
        // Removing the anchor leaves the last pick still in the selection, or no anchor at all.
        setSelection({ selected: next, anchor: anchor === key ? ([...next].at(-1) ?? null) : anchor });
      } else {
        next.add(key);
        setSelection({ selected: next, anchor: key });
      }
      return true;
    }
    if (e.shiftKey) {
      const to = keys.indexOf(key);
      const start = from === -1 ? to : from;
      setSelection({ selected: new Set(keys.slice(Math.min(start, to), Math.max(start, to) + 1)), anchor: from === -1 ? key : anchor });
      return true;
    }
    setSelection(none);
    return false;
  };

  /**
   * `moving` dropped where they are in `order` (their group's, as it now goes): ranked between the rows either side of them.
   * With some not dragged yet (or two the same), rank only this creator's sessions, never anyone else's.
   */
  const reorder = (rows: Ordered[], order: string[], moving: string[]) => {
    const ranks = new Map(rows.map((r) => [r.key, r.rank]));
    const at = order.indexOf(moving[0] ?? "");
    const before = ranks.get(order[at - 1] ?? "") ?? null;
    const after = ranks.get(order[at + moving.length] ?? "") ?? null;
    const ranked = (ids: string[], keys: string[]) => keys.flatMap((rank, i) => (ids[i] ? [{ id: ids[i], rank }] : []));
    try {
      if (rows.some((r) => r.rank === null)) throw new Error("Some aren't ranked yet.");
      save(ranked(moving, generateNKeysBetween(before, after, moving.length)));
    } catch {
      save(ranked(order, generateNKeysBetween(null, null, order.length)));
    }
  };

  /** A drag let go over another row of its group (`inGroup`, as it shows): it, and those picked with it, go there. */
  const drop =
    (inGroup: Ordered[]) =>
    ({ active, over }: DragEndEvent) => {
      setDragging(null);
      dropClick();
      const key = String(active.id);
      const onto = over ? String(over.id) : null;
      if (!onto || onto === key) return;
      const keys = inGroup.map((r) => r.key);
      const moving = selected.has(key) ? keys.filter((k) => selected.has(k)) : [key];
      if (moving.includes(onto)) return;
      const rest = keys.filter((k) => !moving.includes(k));
      const at = rest.indexOf(onto) + (keys.indexOf(key) < keys.indexOf(onto) ? 1 : 0);
      reorder(inGroup, [...rest.slice(0, at), ...moving, ...rest.slice(at)], moving);
    };

  return { sensors, selected, dragging, pick, drop, start: (key: string) => setDragging(key), cancel: () => setDragging(null), letGo: () => setSelection(none) };
}

interface BoardTasksProps<R extends Ordered> {
  rows: R[];
  /** How many of them show, the first (its part's See more has the rest); all, if not given. */
  shown?: number;
  order: ReturnType<typeof useBoardOrder>;
  renaming: string | null;
  /** Its board's element, where a drag's copy goes (over the board's scroll, in the board, so it's laid out as its rows are). */
  layer: HTMLElement | null;
  /** A row of it (`drag` its handle). */
  row: (row: R, drag?: Drag) => ReactNode;
}

/**
 * One sortable list, bounded by its own rows even when other people are on the board. Only its first `shown` rows are drawn;
 * a drop ranks all of them, so those past See more keep their places after it.
 */
export function BoardTasks<R extends Ordered>({ rows, shown: count = rows.length, order, renaming, layer, row }: BoardTasksProps<R>) {
  // What's dragged: the task held; it picked, those picked with it too, folded into it (out of the list till it's let go), so
  // only the rest make way as it goes, and they land together, in their order, where it does.
  const drawn = count < rows.length ? rows.slice(0, count) : rows;
  const held = drawn.find((r) => r.key === order.dragging);
  const along = held && order.selected.has(held.key) ? drawn.filter((r) => r !== held && order.selected.has(r.key)) : [];
  const shown = along.length > 0 ? drawn.filter((r) => !along.includes(r)) : drawn;
  return (
    <DndContext
      sensors={order.sensors}
      collisionDetection={closestCenter}
      measuring={MEASURE}
      modifiers={ALONG}
      onDragStart={({ active }) => order.start(String(active.id))}
      onDragCancel={order.cancel}
      onDragEnd={order.drop(rows)}
    >
      <SortableContext items={shown.map((r) => r.key)} strategy={verticalListSortingStrategy}>
        <div className="kanban-rows">
          {shown.map((task) => (
            <SortableTask key={task.key} id={task.key} disabled={renaming === task.key}>
              {(drag) => row(task, drag)}
            </SortableTask>
          ))}
        </div>
      </SortableContext>
      {/* In its board, over its scroll (which clips nothing of it), laid out as its rows are there. */}
      {layer && createPortal(<DragOverlay dropAnimation={null}>{held && <DragRow task={held} count={1 + along.length} row={row} />}</DragOverlay>, layer)}
    </DndContext>
  );
}

/**
 * What's dragged, over the board: the task held, as its row is there, on a lifted card; picked with
 * others, how many go in all, a Count where its title's in from. Its box is the held task's own, which where they land is
 * measured by; the card hangs from its top.
 */
function DragRow<R extends Ordered>({ task, count, row }: { task: R; count: number; row: (row: R) => ReactNode }) {
  return (
    <div className="drag-stack">
      <div className="drag-stack-card">
        {row(task)}
        {count > 1 && <span className="count drag-count">{count}</span>}
      </div>
    </div>
  );
}
