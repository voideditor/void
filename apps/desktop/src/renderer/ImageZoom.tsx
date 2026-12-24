import clsx from "clsx";
import { Minus, Plus } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { platform } from "./api";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";

const MAX = 8;
const STOPS = [1.25, 1.5, 2, 3, 4, 6];
const FIT = { scale: 1, x: 0, y: 0, eased: false };
type View = typeof FIT;
type Drag = { view: View; x: number; y: number };

/** Distances from center in widths and heights of the fitted image. The same point stays in view across a resize. */
function point(img: HTMLImageElement, e: { clientX: number; clientY: number }) {
  return { x: (e.clientX - img.offsetLeft) / img.offsetWidth - 0.5, y: (e.clientY - img.offsetTop) / img.offsetHeight - 0.5 };
}

/** Stop when an edge reaches its original place, so the whole fitted box stays covered. */
function pan(scale: number, x: number, y: number, eased = false): View {
  const limit = (scale - 1) / 2;
  const bound = (v: number) => Math.min(limit, Math.max(-limit, v));
  return { scale, x: bound(x), y: bound(y), eased };
}

/** Scale the distance from the pointer to the image's center by the same factor as the image. */
function zoom(view: View, to: number, at = { x: 0, y: 0 }, eased = true): View {
  const scale = Math.max(1, Math.min(MAX, to));
  const ratio = scale / view.scale;
  return pan(scale, at.x + (view.x - at.x) * ratio, at.y + (view.y - at.y) * ratio, eased);
}

/**
 * Whether a mouse's wheel turned, not two fingers on a trackpad. A trackpad's wheelDelta follows its pixels, rounded: 3 to each
 * on a Mac, 1 on Windows. A wheel's counts notches, 120 each. On Linux both follow pixels, but only a wheel goes by whole notches.
 */
function turned(e: WheelEvent) {
  const delta = "wheelDeltaY" in e ? Number(e.wheelDeltaY) : 0;
  if (platform === "linux") return delta !== 0 && delta % 120 === 0;
  return Math.abs(delta + e.deltaY * (platform === "darwin" ? 3 : 1)) >= 2;
}

function next(scale: number, by: number) {
  if (by > 0) return Math.min(MAX, ...STOPS.filter((s) => s > scale));
  if (by < 0) return Math.max(1, ...STOPS.filter((s) => s < scale));
  return 1;
}

export function useImageZoom(image: RefObject<HTMLImageElement | null>, closing: RefObject<boolean>) {
  const viewer = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [view, setView] = useState(FIT);
  const { scale, x, y, eased } = view;
  useLayoutEffect(() => {
    const box = viewer.current;
    if (!box) return;
    let last = 0;
    let turning = false;
    // Chromium sends a trackpad pinch as Ctrl+wheel. React's wheel listeners are passive: take the gesture here
    // so it never zooms the window or scrolls the chat. Accumulate every delta even within one frame.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const img = image.current;
      if (!img || closing.current) return;
      if (!e.ctrlKey) {
        // Told as a scroll starts, for all of it: partway, a wheel spun fast can pass for a trackpad.
        const now = performance.now();
        if (now - last > 100) turning = turned(e);
        last = now;
      }
      if (e.ctrlKey || turning) {
        const at = e.target === img ? point(img, e) : FIT;
        const pixels = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : e.deltaY * 16;
        const factor = Math.exp(-pixels * (e.ctrlKey ? 0.01 : 0.002));
        setView((old) => zoom(old, old.scale * factor, at, false));
      } else {
        const dx = e.deltaX / img.offsetWidth;
        const dy = e.deltaY / img.offsetHeight;
        setView((old) => pan(old.scale, old.x - dx, old.y - dy));
      }
    };
    box.addEventListener("wheel", wheel, { passive: false });
    return () => {
      box.removeEventListener("wheel", wheel);
      // A swipe's momentum can outlast the viewer: the rest of it never scrolls the chat behind.
      const rest = (e: WheelEvent) => {
        if ("momentum" in e && e.momentum) e.preventDefault();
        else window.removeEventListener("wheel", rest);
      };
      window.addEventListener("wheel", rest, { passive: false });
    };
  }, [image, closing]);
  const step = (by: number) => {
    if (!closing.current) setView((old) => zoom(old, next(old.scale, by)));
  };
  // A click zooms nothing: only a pinch, a mouse's wheel, the bar's buttons or keys do, as the user chooses.
  const imageProps = {
    className: clsx("image-viewer-image", scale > 1 && "zoomed", eased && "eased"),
    style: { transform: scale === 1 ? "none" : `translate(${x * 100}%, ${y * 100}%) scale(${scale})` },
    onPointerDown(e: PointerEvent<HTMLImageElement>) {
      if (!e.isPrimary || e.button !== 0) return;
      e.preventDefault(); // Keep keyboard focus on the controls.
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { view, x: e.clientX, y: e.clientY };
    },
    onPointerMove(e: PointerEvent<HTMLImageElement>) {
      const start = drag.current;
      const img = e.currentTarget;
      if (!start || closing.current || !img.hasPointerCapture(e.pointerId)) return;
      const from = start.view;
      const dx = (e.clientX - start.x) / img.offsetWidth;
      const dy = (e.clientY - start.y) / img.offsetHeight;
      if (from.scale > 1) setView(pan(from.scale, from.x + dx, from.y + dy));
    },
  };
  return { viewer, imageProps, step, scale };
}

export function ZoomControls({ scale, step }: { scale: number; step: (by: number) => void }) {
  return (
    <>
      <Tip label={<>Zoom out<Keys keys="−" className="tip-keys" /></>}>
        <button type="button" className="icon-button" aria-label="Zoom out" aria-keyshortcuts="-" aria-disabled={scale === 1} onClick={() => step(-1)}><Minus size={16} /></button>
      </Tip>
      <Tip label={<>Reset zoom<Keys keys="0" className="tip-keys" /></>}>
        <button type="button" className="button ghost" aria-label="Reset zoom" aria-keyshortcuts="0" onClick={() => step(0)}>
          <span aria-live="polite">{Math.round(scale * 100)}%</span>
        </button>
      </Tip>
      <Tip label={<>Zoom in<Keys keys="+" className="tip-keys" /></>}>
        <button type="button" className="icon-button" aria-label="Zoom in" aria-keyshortcuts="Plus =" aria-disabled={scale === MAX} onClick={() => step(1)}><Plus size={16} /></button>
      </Tip>
    </>
  );
}
