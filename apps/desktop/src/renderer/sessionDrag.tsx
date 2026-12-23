import { useEffect, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { MovePlan } from "../shared/moves";
import type { AppState } from "../shared/types";
import { api } from "./api";
import { useConfirm, type Confirm } from "./ConfirmDialog";
import { moveQuestion } from "./MovePreview";
import { queryClient, stateKey, updateState } from "./queries";
import { DRAG, dropClick } from "./sortableTabs";
import { showError } from "./ui/ErrorPopups";

/**
 * Moving sessions (docs/design.md, Moving sessions; the user's calls, Dec 22): every session and tab dragged by the pointer (a
 * few pixels first: a click's a click), what's dragged following beside it (DragLook), where it'd go lit (`data-lit`). A
 * session (its row in the sidebar, or its own tab, the first) onto another's row, or onto the tab bar shown, merged into that
 * one; a tab (in its bar, or its row under its session's in the sidebar) onto the sidebar, a session of its own, or onto
 * another session's row (or a tab's row under it) or the tab bar shown, that one's tab; along its own bar, its place among its
 * tabs. Each but that last asks first, by what it'd do (MovePreview). Let go anywhere else, or after Escape, and nothing
 * changes. Not the browser's own drag: a tab's press is kept from picking it (it's picked as it's clicked), which would keep
 * that from starting.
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
 * project's); along it (a tab bar), where (`spot`: its place among the tabs there, the session's own 0, so 1 on); and what
 * dropping it there does.
 */
export type DropTarget = {
  accepts: (dragged: Dragged) => boolean | string;
  spot?: (dragged: Dragged, x: number) => number | null;
  drop: (dragged: Dragged, spot: number | null) => void;
};

type Drag = { dragged: Dragged; over: string | null; spot: number | null; at: { x: number; y: number }; size: { width: number; height: number } };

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

/** Where what's dragged would go if let go in `key`: there (it takes it), the place it sends it to (one that takes it), or nowhere. */
function placeFor(key: string | undefined, dragged: Dragged): string | null {
  const answer = key ? targets.get(key)?.accepts(dragged) : false;
  if (typeof answer === "string") return targets.get(answer)?.accepts(dragged) === true ? answer : null;
  return answer && key ? key : null;
}

/** The place under the point (x, y) what's dragged would go to, and where along it: the innermost place there decides; none, nowhere. */
function targetAt(x: number, y: number, dragged: Dragged): Pick<Drag, "over" | "spot"> {
  const under = document.elementsFromPoint(x, y).find((el) => !el.closest(".drag-cover"));
  const over = placeFor(under?.closest<HTMLElement>("[data-drop]")?.dataset.drop, dragged);
  return { over, spot: over ? (targets.get(over)?.spot?.(dragged, x) ?? null) : null };
}

/**
 * A place a drag can end (`key`, one on the page): its element's props, `data-lit` while what's dragged would go there whole
 * (not along it: useDropSpot). None for a null `target`.
 */
export function useDropTarget(key: string, target: DropTarget | null): { "data-drop"?: string; "data-lit"?: true } {
  useEffect(() => {
    if (!target) return;
    targets.set(key, target);
    return () => {
      if (targets.get(key) === target) targets.delete(key);
    };
  }, [key, target]);
  const lit = useSyncExternalStore(subscribe, () => drag?.over === key && drag.spot === null);
  if (!target) return {};
  return lit ? { "data-drop": key, "data-lit": true } : { "data-drop": key };
}

/** Where along `key` what's dragged would go (DropTarget's `spot`), while it's there. */
export const useDropSpot = (key: string): number | null => useSyncExternalStore(subscribe, () => (drag?.over === key ? drag.spot : null));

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
      drag = { dragged, over: null, spot: null, at, size: { width: box.width, height: box.height } };
    }
    if (drag) set({ ...drag, at, ...targetAt(at.x, at.y, dragged) });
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
    const { over, spot } = canceled || !drag ? { over: null, spot: null } : drag;
    set(null);
    if (over) targets.get(over)?.drop(dragged, spot);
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

/** The app's own dialog (ConfirmDialog), as DragLook has it: a move's asked there first. */
let ask: Confirm = async () => false;

/**
 * What's dragged, following the pointer just below and right of it, as tall as what was pressed and no wider: a lifted card
 * (docs/design.md, Moving sessions), its icon and name as its row or tab has them. Over a cover the whole window wide, which
 * has the pointer the whole drag (grabbing), so nothing under it looks pointed at.
 */
export function DragLook() {
  const confirm = useConfirm();
  useEffect(() => void (ask = confirm), [confirm]);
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

/** A move asked first, by what it'd do (its plan, the main process's: an error says why it can't be); yes, done (regroup). */
async function asked(plan: () => Promise<MovePlan>, done: () => Promise<AppState>, failed: string, shown: string): Promise<void> {
  const what = await plan().catch((err: unknown) => {
    showError(failed, err);
  });
  const state = queryClient.getQueryData<AppState>(stateKey);
  if (what && state && (await ask(moveQuestion(what, state)))) regroup(done, failed, shown);
}

/** A session dropped on another (its row, a tab's row under it, or its tab bar): merged into it, its chats that one's tabs. */
const joinSession = (d: Dragged, into: string) => void asked(() => api.planJoin(d.session, into), () => api.joinSession(d.session, into), "Couldn’t merge these sessions", d.session);

/** A tab dropped on the sidebar, a session of its own (`into` null); on another session (its row, a tab's row, its tab bar), that one's tab. */
const moveTab = (d: Dragged, into: string | null) => void asked(() => api.planMove(d.id, into), () => api.moveTab(d.id, into), "Couldn’t move that tab", d.id);

/** A session's tabs (their chats) in a new order: shown so at once (each its place, `tabOrder`), then saved. */
function orderTabs(session: string, ids: string[]): void {
  const placed = (s: AppState): AppState => ({ ...s, threads: s.threads.map((t) => (ids.includes(t.id) ? { ...t, tabOrder: ids.indexOf(t.id) } : t)) });
  void updateState(() => api.orderTabs(session, ids), placed).catch((err: unknown) => showError("Couldn’t move that tab", err));
}

/** Dropped on a session's row, or a tab's row under it (`session`, its own chat): another session of its project merges into it; another's tab joins it. */
export const rowTarget = (session: string, projectId: string | null): DropTarget => ({
  accepts: (d) => d.projectId === projectId && d.session !== session,
  drop: (d) => (d.kind === "session" ? joinSession(d, session) : moveTab(d, session)),
});

/** A project in the sidebar, its row and the room among its sessions: a tab of one of them dropped there, a session of its own. */
export const projectTarget = (projectId: string): DropTarget => ({
  accepts: (d) => d.kind === "tab" && d.projectId === projectId,
  drop: (d) => moveTab(d, null),
});

/** The sidebar's own room, round its projects: a tab's project's. */
export const SIDEBAR: DropTarget = { accepts: (d) => d.kind === "tab" && `project:${d.projectId}`, drop: (d) => moveTab(d, null) };

/** Where along a bar's tabs (the session's own first) the point x is: before the first whose middle's past it; never before the own one. */
function placeAt(tabs: readonly Element[], x: number): number {
  const i = tabs.findIndex((t) => {
    const box = t.getBoundingClientRect();
    return x < box.left + box.width / 2;
  });
  return Math.max(1, i === -1 ? tabs.length : i);
}

/** `order` (a session's tabs but its own) with `id` put at `spot` (1 on: the own tab's 0). */
function reordered(order: readonly string[], id: string, spot: number): string[] {
  const from = order.indexOf(id);
  const to = spot - 1 - (from >= 0 && from < spot - 1 ? 1 : 0);
  const rest = order.filter((t) => t !== id);
  rest.splice(Math.max(0, Math.min(rest.length, to)), 0, id);
  return rest;
}

/**
 * The tab bar of the session shown (`session`, its own chat; `order`, its other tabs' chats, in their order; `tabs`, the bar's
 * tabs as drawn): another session of its project merges into it, another's tab joins it; one of its own tabs goes where it's
 * let go among them, never before its own, the first.
 */
export function tabBarTarget(session: string, projectId: string | null, bar: { order: readonly string[]; tabs: () => readonly Element[] }): DropTarget {
  return {
    accepts: (d) => d.projectId === projectId && (d.session !== session || (d.kind === "tab" && bar.order.includes(d.id))),
    spot: (d, x) => (d.session === session ? placeAt(bar.tabs(), x) : null),
    drop: (d, spot) => {
      if (d.session !== session) return d.kind === "session" ? joinSession(d, session) : moveTab(d, session);
      const next = spot === null ? null : reordered(bar.order, d.id, spot);
      if (next?.some((id, i) => id !== bar.order[i])) orderTabs(session, next);
    },
  };
}
