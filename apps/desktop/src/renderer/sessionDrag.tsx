import { useEffect, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { AppState } from "../shared/types";
import { api } from "./api";
import { updateState } from "./queries";
import { DRAG, dropClick } from "./sortableTabs";
import { showError } from "./ui/ErrorPopups";

/**
 * Sessions dragged together (docs/design.md, Sessions dragged together): a session's row in the sidebar onto another's, or onto
 * the tab bar of the one shown, its chats that one's tabs; an agent's tab onto the sidebar, a session of its own, or onto
 * another session's row, that one's tab. By the pointer (a few pixels first: a click's a click), what's dragged following it
 * (DragLook), where it'd go lit (`data-lit`); let go anywhere else, or Escape, and nothing changes. Not the browser's own drag:
 * a tab's press is kept from picking it (it's picked as it's clicked), which would keep that from starting.
 */
export type Dragged = {
  kind: "session" | "tab";
  /** A session's own chat; a tab's chat. */
  id: string;
  /** Its session's own chat. */
  session: string;
  projectId: string | null;
  /** As its row or tab has them. */
  label: string;
  icon?: ReactNode;
};

/**
 * Where a drag can end: whether what's dragged goes there (true), or to another place (its key: the sidebar's own room is its
 * project's), and what dropping it there does.
 */
export type DropTarget = { accepts: (dragged: Dragged) => boolean | string; drop: (dragged: Dragged) => void };

type Drag = { dragged: Dragged; over: string | null; at: { x: number; y: number }; size: { width: number; height: number } };

/** How far below and right of the pointer what's dragged follows it, as VS Code's drag image does: what it's over stays in sight. */
const BESIDE = 12;

let drag: Drag | null = null;
const listeners = new Set<() => void>();
const targets = new Map<string, DropTarget>();

function set(next: Drag | null): void {
  drag = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The place under the point (x, y) what's dragged would go to: the innermost place there decides; none, nowhere. */
function targetAt(x: number, y: number, dragged: Dragged): string | null {
  const under = document.elementsFromPoint(x, y).find((el) => !el.closest(".drag-cover"));
  const key = under?.closest<HTMLElement>("[data-drop]")?.dataset.drop;
  const answer = key ? targets.get(key)?.accepts(dragged) : false;
  if (typeof answer !== "string") return answer && key ? key : null;
  return targets.get(answer)?.accepts(dragged) === true ? answer : null;
}

/**
 * A place a drag can end (`key`, one on the page): its element's props, `data-lit` while what's dragged would go there. None
 * for a null `target`.
 */
export function useDropTarget(key: string, target: DropTarget | null): { "data-drop"?: string; "data-lit"?: true } {
  useEffect(() => {
    if (!target) return;
    targets.set(key, target);
    return () => {
      if (targets.get(key) === target) targets.delete(key);
    };
  }, [key, target]);
  const lit = useSyncExternalStore(subscribe, () => drag?.over === key);
  if (!target) return {};
  return lit ? { "data-drop": key, "data-lit": true } : { "data-drop": key };
}

/** What starts `dragged`'s drag on its element, as it's pressed and moved: none for null. */
export const dragFrom = (dragged: Dragged | null) => (dragged ? { onPointerDown: (e: ReactPointerEvent<HTMLElement>) => press(e, dragged) } : {});

/** A plain press of the main button (⌘- and ⇧-clicks pick rows): moved a few pixels, the drag starts; let go, it's dropped. */
function press(e: ReactPointerEvent<HTMLElement>, dragged: Dragged): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || drag) return;
  const source = e.currentTarget;
  const pointer = e.pointerId;
  const start = { x: e.clientX, y: e.clientY };
  let started = false;
  let canceled = false;
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== pointer || canceled) return;
    if (!started && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG.activationConstraint.distance) return;
    const at = { x: ev.clientX, y: ev.clientY };
    if (!started) {
      started = true;
      getSelection()?.removeAllRanges();
      const box = source.getBoundingClientRect();
      drag = { dragged, over: null, at, size: { width: box.width, height: box.height } };
    }
    if (drag) set({ ...drag, at, over: targetAt(at.x, at.y, dragged) });
  };
  const stop = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("blur", cancel);
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== pointer) return;
    stop();
    if (!started) return;
    // The click it ends in isn't one.
    dropClick();
    const over = canceled ? null : (drag?.over ?? null);
    set(null);
    if (over) targets.get(over)?.drop(dragged);
  };
  const cancel = () => {
    stop();
    if (started) set(null);
  };
  // Escape puts it back at once; the click its press ends in still isn't one.
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape" || !started || canceled) return;
    ev.preventDefault();
    ev.stopPropagation();
    canceled = true;
    set(null);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
  window.addEventListener("blur", cancel);
}

/**
 * What's dragged, following the pointer just below and right of it, as tall as what was pressed and no wider: a lifted card
 * (docs/design.md, Sessions dragged together), its icon and name as its row or tab has them. Over a cover the whole window
 * wide, which has the pointer the whole drag (grabbing), so nothing under it looks pointed at.
 */
export function DragLook() {
  const now = useSyncExternalStore(subscribe, () => drag);
  if (!now) return null;
  const { dragged, at, size } = now;
  const style = { height: size.height, maxWidth: size.width, transform: `translate(${at.x + BESIDE}px, ${at.y + BESIDE}px)` };
  return createPortal(
    <div className="drag-cover" aria-hidden>
      <div className="drag-look" style={style}>
        <span className={dragged.kind === "tab" ? "main-tab" : "row-main"}>
          {dragged.icon}
          <span className="label">{dragged.label}</span>
        </span>
      </div>
    </div>,
    document.body,
  );
}

/**
 * What a drop asked of the main process, then the chat dragged shown where it went: unless you've clicked or typed since,
 * which that would take you from. Failed, why.
 */
function regroup(request: () => Promise<AppState>, failed: string, shown: string): void {
  let away = false;
  const went = () => void (away = true);
  window.addEventListener("pointerdown", went, true);
  window.addEventListener("keydown", went, true);
  void updateState(request)
    .then(
      () => !away && window.dispatchEvent(new CustomEvent("void:open-chat", { detail: shown })),
      (err: unknown) => showError(failed, err),
    )
    .finally(() => {
      window.removeEventListener("pointerdown", went, true);
      window.removeEventListener("keydown", went, true);
    });
}

/** A session dropped on another's row, or on its tab bar: its chats that one's tabs. */
export const joinSession = (dragged: Dragged, into: string) => regroup(() => api.joinSession(dragged.session, into), "Couldn’t merge these sessions", dragged.id);

/** A tab dropped on the sidebar, a session of its own (`into` null); on another session's row, that one's tab. */
export const moveTab = (dragged: Dragged, into: string | null) => regroup(() => api.moveTab(dragged.id, into), "Couldn’t move that tab", dragged.id);

/** A tab anywhere on the sidebar but another session's row of its project: its project's, where it'd be a session of its own. */
const leaving = (d: Dragged) => d.kind === "tab" && `project:${d.projectId}`;

/** Dropped on a session's row (`session`, its own chat): another session of its project joins it; a tab of another's moves to it. */
export const rowTarget = (session: string, projectId: string | null): DropTarget => ({
  accepts: (d) => (d.kind === "tab" && (d.session === session || d.projectId !== projectId) ? leaving(d) : d.session !== session && d.projectId === projectId),
  drop: (d) => (d.kind === "session" ? joinSession(d, session) : moveTab(d, session)),
});

/** A project in the sidebar, its row and its sessions under it: a tab of one of them dropped there, a session of its own. */
export const projectTarget = (projectId: string): DropTarget => ({
  accepts: (d) => d.kind === "tab" && (d.projectId === projectId || leaving(d)),
  drop: (d) => moveTab(d, null),
});

/** The sidebar's own room (round its projects): a tab's project's, as its project is. */
export const SIDEBAR: DropTarget = { accepts: leaving, drop: (d) => moveTab(d, null) };

/** The tab bar of the session shown (`session`, its own chat): another session of its project dropped on it joins it. */
export const tabBarTarget = (session: string, projectId: string | null): DropTarget => ({
  accepts: (d) => d.kind === "session" && d.session !== session && d.projectId === projectId,
  drop: (d) => joinSession(d, session),
});
