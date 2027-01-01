import type { FileUIPart } from "ai";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, FileSymlink, FileText, Folder, X, type LucideIcon } from "lucide-react";
import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { LINKED_FILE } from "../shared/attachmentTypes";
import type { Attachment, PickedAttachment } from "../shared/types";
import { api, errorMessage, platform } from "./api";
import { attachmentText, OpenAttachment, previewImage } from "./attachmentFiles";
import { attachmentsOf, droppedFiles, FOLDER_TYPE, TURNED_AWAY } from "./attachments";
import { imageMenu } from "./imageMenu";
import { useImageZoom, ZoomControls } from "./ImageZoom";
import { WORDS } from "./MessageField";
import { MenuOn, RightClickMenu } from "./RightClickMenu";
import { Tip } from "./Tip";
import { DialogClose } from "./ui/DialogClose";
import { showError } from "./ui/ErrorPopups";
import "./FileCards.css";

/**
 * Attachments (docs/design.md, Attachments): a file sent with a message, or to be, as a card, the same in the input box, in an
 * edit box and in the chat; an image opened bigger over the window, from its card and back; and files dropped anywhere on the
 * window, taken by the box they're for.
 */

/** Where a file came from, where that isn't known: sent before it was kept, or dragged from a page (on no disk). */
const UNKNOWN_FROM = "Local file";

function FileLabel({ icon: Icon, name, from }: { icon: LucideIcon; name: string; from: string }) {
  return (
    <>
      <Icon size={16} />
      <span className="file-card-words">
        <span className="file-card-name">{name}</span>
        <span className="file-card-from"><bdi>{from}</bdi></span>
      </span>
    </>
  );
}

/** Reveal the original without opening it or reading its contents. */
function LinkedFile({ file, name }: { file: Attachment; name: string }) {
  const path = attachmentText(file);
  const action = platform === "darwin" ? "Show in Finder" : "Show in folder";
  const reveal = () => {
    if (path) void api.openInEditor("finder", path).catch((err: unknown) => showError("Couldn’t show linked file", err));
  };
  return (
    <Tip label={`${action} · ${path ?? name}`}>
      <button type="button" className="file-card-open" aria-label={`${action} · ${name}`} onClick={reveal}>
        <FileLabel icon={FileSymlink} name={name} from="Linked file" />
      </button>
    </Tip>
  );
}

function CardContent({ file, name }: { file: Attachment; name: string }) {
  const open = useContext(OpenAttachment);
  if (file.mediaType === LINKED_FILE) return <LinkedFile file={file} name={name} />;
  if (previewImage(file.mediaType)) return <ImageCard file={file} name={name} />;
  const label = <FileLabel icon={file.mediaType === FOLDER_TYPE ? Folder : FileText} name={name} from={file.from || UNKNOWN_FROM} />;
  if (!open) return <span className="file-card-open">{label}</span>;
  return <button type="button" className="file-card-open" aria-label={name} onClick={() => open(file)}>{label}</button>;
}

/** An image's card: clicked, or opened from its menu, bigger over the window. */
function ImageCard({ file, name }: { file: Attachment; name: string }) {
  // The card its menu's for: right-clicked just before (its menu's MenuOn's, which keeps a ref of its own).
  const clicked = useRef<HTMLElement | null>(null);
  const view = () => {
    if (clicked.current) viewFrom([file], clicked.current);
  };
  return (
    <MenuOn entries={() => imageMenu(file, view)}>
      <button type="button" className="file-card-open" aria-label={name} onContextMenu={(e) => (clicked.current = e.currentTarget)} onClick={(e) => viewFrom([file], e.currentTarget)}>
        <img src={file.url} alt="" draggable={false} />
      </button>
    </MenuOn>
  );
}

/**
 * A file as a card, 56 tall: an image, itself alone, nothing about where it came from; any other file, its icon, its name and,
 * under it, where it came from (Attachment.from; where that isn't known, UNKNOWN_FROM).
 * Clicked, an image opens bigger over the window (ImageViewer), a link reveals the original and other files open in Files. With
 * `onRemove`, its × on its top-right corner, shown as it's pointed at.
 */
export function FileCard({ file, onRemove }: { file: Attachment; onRemove?: (() => void) | undefined }) {
  const image = previewImage(file.mediaType);
  const name = file.filename ?? (image ? "Image" : "File");
  return (
    <span className={clsx("file-card", image && "image")} data-name={name}>
      <CardContent file={file} name={name} />
      {onRemove && (
        <button type="button" className="file-card-remove" aria-label="Remove" onClick={onRemove}>
          <X size={12} />
        </button>
      )}
    </span>
  );
}

/** A row of them (`className` says where: the input box's, an edit box's, a message's); nothing, with none. */
export function FileCards({ files, className, onRemove }: { files: Attachment[]; className: string; onRemove?: ((file: FileUIPart) => void) | undefined }) {
  if (files.length === 0) return null;
  return (
    <div className={className}>
      {files.map((file, i) => (
        <FileCard key={i} file={file} onRemove={onRemove && (() => onRemove(file))} />
      ))}
    </div>
  );
}

// ---- An image opened: grown from its card to fit the window; back into it even when zoomed.

type Viewing = { files: FileUIPart[]; start: number; from: HTMLImageElement | null };
let viewing: Viewing | null = null;
const watching = new Set<() => void>();
const setViewing = (next: Viewing | null) => {
  viewing = next;
  for (const changed of watching) changed();
};
const watch = (changed: () => void) => {
  watching.add(changed);
  return () => void watching.delete(changed);
};

/** Open at the clicked image. A run of tools supplies its images in order, including those past the first few. */
export function viewFrom(files: FileUIPart[], card: HTMLElement, start = 0) {
  if (files[start]) setViewing({ files, start, from: card.querySelector("img") });
}

const MS = 240;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";

/**
 * The image shown as its card shows it, from where it shows: scaled evenly to cover the card, on its middle, cut to the card's
 * rounded box, as the card crops it. Played to the image itself (none), it grows out of the card; back, it shrinks into it.
 */
function asCard(from: HTMLImageElement, image: HTMLImageElement): Keyframe {
  const card = from.getBoundingClientRect();
  // Keyframes are relative to the fitted box, not the transformed (zoomed or still opening) image.
  const at = { left: image.offsetLeft, top: image.offsetTop, width: image.offsetWidth, height: image.offsetHeight };
  if (!card.width || !card.height || !at.width || !at.height) return { opacity: 0 };
  const radius = parseFloat(getComputedStyle(from.parentElement ?? from).borderRadius);
  const scale = Math.max(card.width / at.width, card.height / at.height);
  const dx = card.left + card.width / 2 - (at.left + at.width / 2);
  const dy = card.top + card.height / 2 - (at.top + at.height / 2);
  const inX = Math.max(0, (at.width - card.width / scale) / 2);
  const inY = Math.max(0, (at.height - card.height / scale) / 2);
  return { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, clipPath: `inset(${inY}px ${inX}px round ${radius / scale}px)` };
}

const AS_ITSELF = { transform: "none", clipPath: "inset(0px 0px round var(--radius-lg))" };

/** Start from exactly what's on screen, even partway through a zoom. */
function shrink(image: HTMLImageElement, back: Keyframe | null, ms: number) {
  const { transform, clipPath } = getComputedStyle(image);
  const here = { transform, clipPath: clipPath === "none" ? AS_ITSELF.clipPath : clipPath };
  for (const animation of image.getAnimations()) animation.cancel();
  return image.animate([here, back ?? { ...here, opacity: 0 }], { duration: ms, easing: EASE, fill: "forwards" });
}

/** The image opened, if one is; mounted once, by the app. */
export function ImageViewer() {
  const shown = useSyncExternalStore(watch, () => viewing);
  return shown ? createPortal(<Viewer {...shown} />, document.body) : null;
}

const ZOOM_KEYS = new Map([["+", 1], ["=", 1], ["-", -1], ["0", 0]]);

/** Keep the focus on the viewer's controls. Leave the window's own zoom shortcuts alone. */
function viewerKey(e: ReactKeyEvent, close: () => void, move: (by: number) => void, zoom: (by: number) => void) {
  // The image menu is in a portal. Its keys belong to the menu until it's dismissed.
  if (e.target instanceof Node && !e.currentTarget.contains(e.target)) return;
  const by = e.metaKey || e.ctrlKey || e.altKey ? undefined : ZOOM_KEYS.get(e.key);
  if (by !== undefined) zoom(by);
  else if (e.key === "Escape") close();
  else if (e.key === "ArrowLeft") move(-1);
  else if (e.key === "ArrowRight") move(1);
  else if (e.key === "Tab") {
    const buttons = [...e.currentTarget.querySelectorAll("button")];
    const at = Math.max(0, buttons.findIndex((button) => button === document.activeElement));
    buttons[(at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus();
  } else return;
  e.preventDefault();
  e.stopPropagation();
}

/**
 * Grow from the clicked card, hiding just that copy. Fade out on another slide or if the card has gone away.
 * With less motion asked for, show and dismiss at once.
 */
function Viewer({ files, start, from }: Viewing) {
  const [index, setIndex] = useState(start);
  const file = files[index];
  const image = useRef<HTMLImageElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const zoom = useImageZoom(image, closing);
  const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : MS;
  useLayoutEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusIn = () => closeButton.current?.focus({ preventScroll: true });
    focusIn();
    // Opened from a menu (an image's Open), that menu shuts as it opens, taking the focus with it: the viewer's again a frame on,
    // so its keys (Escape, the arrows) are its own.
    const frame = requestAnimationFrame(() => {
      if (!closeButton.current?.parentElement?.contains(document.activeElement)) focusIn();
    });
    if (from?.isConnected && image.current) image.current.animate([asCard(from, image.current), AS_ITSELF], { duration: ms, easing: EASE });
    dim.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: EASE });
    return () => {
      cancelAnimationFrame(frame);
      // Back where it was; that gone (the menu's entry it was opened from), on the card or thumbnail it was opened from.
      (before?.isConnected ? before : from?.closest("button"))?.focus({ preventScroll: true });
    };
  }, [from, ms]);
  useLayoutEffect(() => {
    if (!from || index !== start) return;
    from.classList.add("viewed");
    return () => from.classList.remove("viewed");
  }, [from, index, start]);
  const move = (by: number) => {
    if (closing.current || files.length === 1) return;
    zoom.step(0);
    setIndex((i) => (i + by + files.length) % files.length);
  };
  const close = () => {
    const [img, backdrop] = [image.current, dim.current];
    if (closing.current || !img || !backdrop) return;
    closing.current = true;
    const back = index === start && from?.isConnected && from.checkVisibility() ? asCard(from, img) : null;
    const going = [shrink(img, back, ms), backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: EASE, fill: "forwards" })];
    void Promise.all(going.map((a) => a.finished)).finally(() => setViewing(null));
  };
  if (!file) return null;
  return (
    <div
      ref={zoom.viewer}
      className="image-viewer"
      role="dialog"
      tabIndex={-1}
      aria-modal="true"
      aria-label={file.filename ?? "Image"}
      onKeyDown={(e) => viewerKey(e, close, move, zoom.step)}
    >
      <div ref={dim} className="overlay image-viewer-dim" onClick={close} />
      <RightClickMenu entries={imageMenu(file)} returnFocus>
        <img key={index} ref={image} {...zoom.imageProps} src={file.url} alt={file.filename ?? "Image"} draggable={false} />
      </RightClickMenu>
      <DialogClose ref={closeButton} onClick={close} />
      <div className="image-viewer-nav">
        {files.length > 1 && (
          <>
            <button type="button" className="icon-button" aria-label="Previous image" aria-keyshortcuts="ArrowLeft" onClick={() => move(-1)}><ChevronLeft size={16} /></button>
            <span aria-live="polite">{index + 1} / {files.length}</span>
            <button type="button" className="icon-button" aria-label="Next image" aria-keyshortcuts="ArrowRight" onClick={() => move(1)}><ChevronRight size={16} /></button>
            <span className="image-viewer-divider" />
          </>
        )}
        <ZoomControls scale={zoom.scale} step={zoom.step} />
      </div>
    </div>
  );
}

// ---- Files dropped anywhere on the window, taken by the box they're for.

/** A box that takes files: an input box, or a message's edit box (`edit`). */
interface Target {
  element: HTMLElement;
  edit: boolean;
  take: (files: FileUIPart[]) => void;
  /** Why some weren't taken, or null, all were. */
  turnedAway: (message: string | null) => void;
  mark: (on: boolean) => void;
  /** When it last had the keyboard's focus (0, never). */
  focusedAt: number;
}

const targets = new Set<Target>();

/**
 * The box files dropped now go to, of those shown: the one with the keyboard's focus; else a message being edited; else the
 * one last typed in; else the first on the page.
 */
function targetNow(): Target | null {
  // A folder dropped onto either settings page never belongs to the chat behind it.
  if (document.querySelector(".page.settings, .page.project-settings")) return null;
  const shown = [...targets].filter((t) => t.element.isConnected && t.element.checkVisibility());
  const focused = shown.find((t) => t.element.contains(document.activeElement));
  if (focused) return focused;
  const order = (a: Target, b: Target) => Number(b.edit) - Number(a.edit) || b.focusedAt - a.focusedAt || (a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  return shown.sort(order)[0] ?? null;
}

/**
 * `ref`'s box takes files dropped on the window while it's the one they're for (targetNow): `take` gets those that can be sent,
 * `turnedAway` says if some couldn't. Whether files are being dragged over the window for it now. With no `take`, it takes none.
 */
export function useFileTarget(ref: RefObject<HTMLElement | null>, draftId: string | null, take: ((files: FileUIPart[]) => void) | null, turnedAway: (message: string | null) => void): boolean {
  const [marked, mark] = useState(false);
  // The newest of them, for a drop: its box's files then, whatever they were when it was first drawn.
  const latest = useRef({ take, turnedAway });
  useLayoutEffect(() => {
    latest.current = { take, turnedAway };
  });
  const taking = take !== null;
  // Give each draft its own target, even when the same box stays mounted across projects.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || !taking) return;
    const target: Target = {
      element,
      edit: draftId === null,
      take: (files) => latest.current.take?.(files),
      turnedAway: (message) => latest.current.turnedAway(message),
      mark,
      focusedAt: element.contains(document.activeElement) ? performance.now() : 0,
    };
    const focused = () => void (target.focusedAt = performance.now());
    element.addEventListener("focusin", focused);
    targets.add(target);
    return () => {
      element.removeEventListener("focusin", focused);
      targets.delete(target);
      mark(false);
    };
  }, [ref, taking, draftId]);
  return marked;
}

/** Never put a late read into the next draft. */
async function addTo(target: Target, files: (File | PickedAttachment)[]) {
  if (!files.length || !targets.has(target)) return;
  const { attached, turnedAway } = await attachmentsOf(files);
  if (!targets.has(target)) return;
  if (attached.length) target.take(attached);
  target.turnedAway(turnedAway ? TURNED_AWAY : null);
}

/** A field files can be given to: an input box's (MessageField), or a message's edit box's. */
const FIELD = `${WORDS}, .message.editing textarea`;
export const fieldOf = (box: HTMLElement | null) => box?.querySelector<HTMLElement>(FIELD);
const locked = (field: Element) => field.matches("[readonly], [aria-readonly=true]");

export async function pickFor(box: HTMLElement | null, kind?: "file" | "folder") {
  const target = [...targets].find((item) => item.element === box);
  const field = fieldOf(box);
  // Not while its button is off either (the box sending). Dictating, the picker takes the focus, which ends it, its words kept.
  if (!target || !field || locked(field) || box?.querySelector(".composer-add:disabled")) return;
  try {
    await addTo(target, await api.pickAttachments(kind));
  } catch (err) {
    if (targets.has(target)) target.turnedAway(errorMessage(err));
  }
  if (targets.has(target) && field.checkVisibility()) field.focus();
}

export function isAttachShortcut(event: KeyboardEvent) {
  const command = platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return command && event.code === "KeyU" && !event.altKey && !event.shiftKey && !event.isComposing && !event.defaultPrevented;
}

/** The active chat can own a shortcut when a button has focus. Editors, terminals and other fields keep their keys. */
function shortcut(event: KeyboardEvent) {
  if (!isAttachShortcut(event)) return;
  const el = document.activeElement;
  if (!el?.matches(`${WORDS}, textarea, button, body`) || el.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .xterm')) return;
  const target = targetNow();
  if (!target || (el.closest("textarea, .composer, .message.editing") && !target.element.contains(el))) return;
  event.preventDefault();
  if (!event.repeat) void pickFor(target.element);
}

/** Clipboard files are only available during paste. Leave text pastes (including undo and selection) to the field. */
function paste(event: ClipboardEvent) {
  const data = event.clipboardData;
  const field = event.target instanceof Element && event.target.closest(FIELD);
  if (!data || event.defaultPrevented || !field || locked(field)) return;
  const target = [...targets].find((item) => item.element.contains(field));
  if (!target) return;
  const files = droppedFiles(data);
  if (!files.length) {
    for (const item of data.items) {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  if (!files.length) return;
  event.preventDefault();
  void addTo(target, files);
}

/**
 * Files dragged anywhere over the window: the box they're for marked; dropped, read (attachmentsOf) and given to it, none opened
 * by the window. Text dragged is left alone, to drop into a field as usual. Mounted once, by the app.
 */
export function useWindowDrops() {
  useEffect(() => {
    let marked: Target | null = null;
    const mark = (target: Target | null) => {
      if (marked === target) return;
      marked?.mark(false);
      marked = target;
      target?.mark(true);
    };
    // How deep in the window's elements the drag is: each one entered counts, each left uncounts (going from one to the next
    // enters it before leaving the last); none, it's off the window. Chromium's leaves don't say where to.
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
    const over = (e: DragEvent) => {
      if (!files(e)) return;
      // Taken even with no box for them, so the window never opens a file dropped on it.
      e.preventDefault();
      const target = targetNow();
      if (e.dataTransfer) e.dataTransfer.dropEffect = target ? "copy" : "none";
      mark(target);
    };
    const entered = (e: DragEvent) => {
      if (!files(e)) return;
      depth++;
      over(e);
    };
    const left = (e: DragEvent) => {
      if (!files(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) mark(null);
    };
    const ended = () => {
      depth = 0;
      mark(null);
    };
    const dropped = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      const target = targetNow();
      mark(null);
      if (!target || !e.dataTransfer) return;
      void addTo(target, droppedFiles(e.dataTransfer));
    };
    window.addEventListener("keydown", shortcut);
    // Before the field's own: an input box's editor takes every paste as text.
    window.addEventListener("paste", paste, true);
    window.addEventListener("dragenter", entered);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", left);
    window.addEventListener("dragend", ended);
    window.addEventListener("drop", dropped);
    return () => {
      window.removeEventListener("keydown", shortcut);
      window.removeEventListener("paste", paste, true);
      window.removeEventListener("dragenter", entered);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", left);
      window.removeEventListener("dragend", ended);
      window.removeEventListener("drop", dropped);
    };
  }, []);
}
