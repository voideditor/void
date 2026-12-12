import { closestCenter, DndContext, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToHorizontalAxis, restrictToParentElement } from "@dnd-kit/modifiers";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ReactNode } from "react";

// The same objects each time: dnd-kit's sensors are made from them. A few pixels' move before a drag keeps plain clicks.
export const DRAG = { activationConstraint: { distance: 5 } };
const ALONG = [restrictToHorizontalAxis, restrictToParentElement];

/** The click a drag ends in, on the tab let go of (or its ×), isn't one: it's taken before it gets there, if it comes. */
export function dropClick() {
  const drop = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", drop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", drop, { capture: true }));
}

/** A row of tabs, `ids` in its order: `onMove` puts the one dragged where the one it's over is. */
export function SortableTabs({ ids, onMove, children }: { ids: string[]; onMove: (from: string, to: string) => void; children: ReactNode }) {
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={ALONG}
      onDragEnd={({ active, over }) => {
        dropClick();
        if (over && active.id !== over.id) onMove(String(active.id), String(over.id));
      }}
      onDragCancel={dropClick}
    >
      <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

/** A tab in `SortableTabs`: not dnd-kit's attributes, as the tab's role is its own. */
export function useSortableTab(id: string) {
  const { setNodeRef, transform, transition, listeners, isDragging } = useSortable({ id });
  return { ref: setNodeRef, style: { transform: CSS.Translate.toString(transform), transition }, listeners, dragging: isDragging };
}
