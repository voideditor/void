import { useEffect, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import type { MovePlan } from "../shared/moves";
import { subtreeOf } from "../shared/sessions";
import type { AppState, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { useConfirm, type Confirm } from "./ConfirmDialog";
import { unfoldOnBoard } from "./foldedSessions";
import { revealOnBoard } from "./moved";
import { moveQuestion } from "./MovePreview";
import { updateState } from "./queries";
import { DRAG, dropClick } from "./sortableTabs";
import { showError } from "./ui/ErrorPopups";

/**
 * Moving sessions (docs/design.md, Moving sessions; the user's calls, Dec 22): every chat of yours, its row in the sidebar or on a
 * board (his call, Dec 26: "it should worko n the board too not just left sidebar") or its tab, dragged by the pointer (a few pixels first: a click's a click), what's dragged following beside it (DragLook), where
 * it'd go lit (`data-lit`): onto another chat's rows (its own and those under it, lit as one), or onto the tab bar shown, under
 * that one, at any depth (the user's call, Dec 24: "should allow nesting infinitely deep"); onto the one it's right under, or
 * one right under it, and the two switch places (his call, Dec 25: "dragged into its subsession, or vice versa"); onto the
 * sidebar, or a board's Sessions, a session of its own; along its own bar, its place among the tabs there. Never onto itself or an agent deeper under
 * it. Each but that last asks first, by what it'd do (MovePreview). Let go anywhere else, or after Escape, and nothing changes.
 * Not the browser's own drag: a tab's press is kept from picking it (it's picked as it's clicked), which would keep that from
 * starting.
 */
export type Dragged = {
  /** Where it's dragged from, which its look as it follows the pointer is (DragLook): its row in the sidebar or on a board, or its tab. */
  from: "row" | "board" | "tab";
  /** Its chat: a session's own, or an agent's at any depth. */
  id: string;
  /** The chat it reports to (none: a session's own). */
  over: string | null;
  /** It and the agents under it, at any depth: where it can't go (read as it's first asked). */
  within: () => ReadonlySet<string>;
  projectId: string | null;
  /** As its row or tab has them. */
  label: string;
  icon?: ReactNode;
};

/** `chat`'s drag (Dragged), its agents among `threads` read as they're first asked of. */
export function draggedChat(chat: Pick<Dragged, "from" | "id" | "label" | "icon"> & { parentId?: string | undefined; projectId: string | null }, threads: readonly ThreadInfo[]): Dragged {
  let within: ReadonlySet<string> | null = null;
  const { parentId, ...rest } = chat;
  return { ...rest, over: parentId ?? null, within: () => (within ??= new Set([chat.id, ...subtreeOf(threads, chat.id).map((t) => t.id)])) };
}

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
/** Let go, what it'd do still being asked of the main process: it's drawn as it was let go till its dialog takes its place, in one frame. */
let settling = false;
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

/** What's under the point (x, y), under the drag's own cover. */
const underCover = (x: number, y: number): Element | null => document.elementsFromPoint(x, y).find((el) => !el.closest(".drag-cover")) ?? null;

/** The place under the point (x, y) what's dragged would go to, and where along it: the innermost place there decides; none, nowhere. */
function targetAt(x: number, y: number, dragged: Dragged): Pick<Drag, "over" | "spot"> {
  const over = placeFor(underCover(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop, dragged);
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

/** How near a list's top or bottom what's dragged scrolls it, faster the nearer. */
const EDGE = 40;

/** The list under the point (x, y) scrolled, near its edge. Whether it was. */
function scrollNear(x: number, y: number): boolean {
  for (let el = underCover(x, y); el; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight || !/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
    const { top, bottom } = el.getBoundingClientRect();
    const was = el.scrollTop;
    if (y - top < EDGE) el.scrollTop -= Math.ceil((EDGE - (y - top)) / 4);
    else if (bottom - y < EDGE) el.scrollTop += Math.ceil((EDGE - (bottom - y)) / 4);
    return el.scrollTop !== was;
  }
  return false;
}

/** Each frame of a drag, its list scrolled near its edge, where it'd go read again as it is. */
function followEdges(): void {
  if (!drag || settling) return;
  const { at, dragged } = drag;
  if (scrollNear(at.x, at.y)) set({ ...drag, ...targetAt(at.x, at.y, dragged) });
  requestAnimationFrame(followEdges);
}

/**
 * A press on a row's button that opens a menu as it's pressed (its ⋯, its history): that menu's alone, never a drag, so dragging to
 * an entry picks it, as on a Mac (the user's call, Dec 31: dragging from ⋯ "glitches out", its row's copy over its menu). Its other
 * buttons (its arrow, a tab's ×) act as they're let go of, so dragged from, the row or tab drags, as the rest of it does.
 */
const opensMenu = (e: ReactPointerEvent<HTMLElement>, on: Element): boolean => {
  const button = on.closest("[aria-haspopup]");
  if (button === null || button === e.currentTarget) return false;
  return e.currentTarget.contains(button);
};

/** A plain press of the main button (⌘- and ⇧-clicks pick rows): moved a few pixels, the drag starts; let go, it's dropped. */
function press(e: ReactPointerEvent<HTMLElement>, dragged: Dragged): void {
  // React passes its menus' presses up to it, though they're not in it.
  if (!(e.target instanceof Element) || !e.currentTarget.contains(e.target) || opensMenu(e, e.target)) return;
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
      requestAnimationFrame(followEdges);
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
    if (over) targets.get(over)?.drop(dragged, spot);
    if (!settling) set(null);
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
        <span className={dragged.from === "tab" ? "main-tab" : "row-main"}>
          {dragged.icon}
          <span className="label">{dragged.label}</span>
        </span>
      </div>
    </div>,
    document.body,
  );
}

/** The chat dragged shown where it went, under `into`: opened; one dragged on a board, its row there, the board kept. */
function showMoved({ from, id }: Dragged, into: string | null): void {
  if (from !== "board") return void window.dispatchEvent(new CustomEvent("void:open-chat", { detail: id }));
  if (into) unfoldOnBoard([into]);
  revealOnBoard(id, () => {});
}

/** What a drop asked of the main process, then `shown`, unless you've clicked or typed since, which that would take you from. Failed, why. */
function regroup(request: () => Promise<AppState>, failed: string, shown: () => void): void {
  let away = false;
  const went = () => void (away = true);
  window.addEventListener("pointerdown", went, true);
  window.addEventListener("keydown", went, true);
  void updateState(request)
    .then(
      () => !away && shown(),
      (err: unknown) => showError(failed, err),
    )
    .finally(() => {
      window.removeEventListener("pointerdown", went, true);
      window.removeEventListener("keydown", went, true);
    });
}

/** A move asked first, by what it'd do (its plan, the main process's: an error says why it can't be); yes, done (regroup). */
async function asked(plan: () => Promise<MovePlan>, done: (what: MovePlan) => Promise<AppState>, failed: string, shown: () => void): Promise<void> {
  settling = true;
  const what = await plan().catch((err: unknown) => {
    showError(failed, err);
  });
  // Its dialog drawn, and what was dragged gone, before the next frame is.
  const answer = what && flushSync(() => ask(moveQuestion(what)));
  settling = false;
  set(null);
  if (what && (await answer)) regroup(() => done(what), failed, shown);
}

/** A chat dropped on another (its rows in the sidebar, or its tab bar), under it, or switched with it, as asked (MovePlan); or on the sidebar (`into` null), a session of its own. */
const moveChat = (d: Dragged, into: string | null) =>
  void asked(() => api.planMove(d.id, into), (what) => (what.kind === "switch" && what.into ? api.switchChats(what.chat.id, what.into.id) : api.moveChat(d.id, into)), "Couldn’t move that chat", () => showMoved(d, into));

/** The agents under a chat (their chats) in a new order along its bar: shown so at once (each its place, `tabOrder`), then saved. */
function orderTabs(over: string, ids: string[]): void {
  const placed = (s: AppState): AppState => ({ ...s, threads: s.threads.map((t) => (ids.includes(t.id) ? { ...t, tabOrder: ids.indexOf(t.id) } : t)) });
  void updateState(() => api.orderTabs(over, ids), placed).catch((err: unknown) => showError("Couldn’t move that tab", err));
}

/** A chat others are dropped on: its project, and the chat it's right under (`over`; none, a session's own). */
export type Onto = { chat: string; projectId: string | null; over: string | null };

/** Whether `d` can be dropped on a chat, one of its project's: it goes under that, or, one right under the other, they switch places. Not it, nor one deeper under it. */
const takes = ({ chat, projectId, over }: Onto, d: Dragged) => d.projectId === projectId && (over === d.id || !d.within().has(chat));

/** Dropped on a chat's rows (its own and those under it): another chat of its project goes under it, or switches places with it. */
export const rowTarget = (onto: Onto): DropTarget => ({ accepts: (d) => takes(onto, d), drop: (d) => moveChat(d, onto.chat) });

/** A project in the sidebar, its row and the room among its sessions: an agent of one of them dropped there, a session of its own. */
export const projectTarget = (projectId: string): DropTarget => ({
  accepts: (d) => d.over !== null && d.projectId === projectId,
  drop: (d) => moveChat(d, null),
});

/** The sidebar's own room, round its projects: an agent's project's. */
export const SIDEBAR: DropTarget = { accepts: (d) => d.over !== null && `project:${d.projectId}`, drop: (d) => moveChat(d, null) };

/** A board's Sessions, round its rows (`projectId`, its project's board; none, every project's): an agent dropped there, a session of its own. */
export const boardTarget = (projectId: string | null): DropTarget => ({
  accepts: (d) => d.over !== null && (projectId === null || d.projectId === projectId),
  drop: (d) => moveChat(d, null),
});

/** The rest of a board: its Sessions'. */
export const BOARD_SESSIONS = "board-sessions";
export const BOARD: DropTarget = { accepts: () => BOARD_SESSIONS, drop: () => {} };

/** Where along a bar's tabs (its own chat's first) the point x is: before the first whose middle's past it; never before the own one. */
function placeAt(tabs: readonly Element[], x: number): number {
  const i = tabs.findIndex((t) => {
    const box = t.getBoundingClientRect();
    return x < box.left + box.width / 2;
  });
  return Math.max(1, i === -1 ? tabs.length : i);
}

/** `order` (a bar's tabs but its own) with `id` put at `spot` (1 on: the own tab's 0). */
function reordered(order: readonly string[], id: string, spot: number): string[] {
  const from = order.indexOf(id);
  const to = spot - 1 - (from >= 0 && from < spot - 1 ? 1 : 0);
  const rest = order.filter((t) => t !== id);
  rest.splice(Math.max(0, Math.min(rest.length, to)), 0, id);
  return rest;
}

/**
 * The tab bar shown (`onto`, its own chat; `order`, the agents under it, in their order; `tabs`, the bar's tabs as drawn):
 * another chat of its project goes under it, or, the one it's right under, switches places with it; one of its own tabs goes
 * where it's let go among them, never before its own, the first.
 */
export function tabBarTarget(onto: Onto, bar: { order: readonly string[]; tabs: () => readonly Element[] }): DropTarget {
  return {
    accepts: (d) => bar.order.includes(d.id) || takes(onto, d),
    spot: (d, x) => (bar.order.includes(d.id) ? placeAt(bar.tabs(), x) : null),
    drop: (d, spot) => {
      if (!bar.order.includes(d.id)) return moveChat(d, onto.chat);
      const next = spot === null ? null : reordered(bar.order, d.id, spot);
      if (next?.some((id, i) => id !== bar.order[i])) orderTabs(onto.chat, next);
    },
  };
}
