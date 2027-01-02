import { ArrowLeft, ArrowRight, LoaderCircle, RotateCw } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { BrowserState } from "../shared/types";
import { api } from "./api";
import { LinkedPreviews } from "./LinkedPreviews";
import { useBrowserState } from "./queries";
import { PageLoading } from "./ui/PageLoading";
import { VoidBraille } from "./ui/VoidBraille";

/**
 * The native view sits above the whole window. Paint its last frame under the overlay before hiding it.
 * A late capture must never hide a tab that's already back in use.
 */
function coverPage(id: string, viewport: HTMLElement) {
  const image = new Image();
  image.alt = "";
  image.draggable = false;
  let cancelled = false;
  const hide = () => {
    if (!cancelled) void api.browserBounds(id, null);
  };
  const paint = async () => {
    const src = await api.browserFrame(id);
    if (cancelled || !src) return;
    image.src = src;
    viewport.append(image);
    await image.decode();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  };
  // A stalled capture mustn't leave a web page taking clicks meant for a dialog. A late frame can still fill the box.
  void Promise.race([paint(), new Promise((resolve) => setTimeout(resolve, 150))]).then(hide, hide);
  return (restored?: Promise<void>) => {
    cancelled = true;
    // Keep this frame in the window until the native view is back over it.
    const remove = () => image.remove();
    if (restored) void restored.then(remove, remove);
    else remove();
  };
}

const POPPER = "data-radix-popper-content-wrapper";

/** A dialog dims the whole window. A menu or tooltip only needs the page to yield if it crosses into its box. */
function pageMode(box: DOMRect) {
  // Settings replaces the whole window.
  if (!box.width || !box.height || document.querySelector("body > .page")) return "hidden";
  for (const el of document.body.children) {
    if (el.matches('[role="dialog"], [role="alertdialog"]')) return "covered";
    if (!el.hasAttribute(POPPER)) continue;
    const r = el.getBoundingClientRect();
    if (r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top) return "covered";
  }
  return "live";
}

/** Watch only portals at the window's root and Radix's positioning wrappers, never changes inside the chat. */
function watchPortals(report: () => void) {
  const moves = new MutationObserver(report);
  const sizes = new ResizeObserver(report);
  const scan = () => {
    moves.disconnect();
    sizes.disconnect();
    for (const el of document.body.children) {
      if (!el.hasAttribute(POPPER)) continue;
      moves.observe(el, { attributeFilter: ["style"] });
      sizes.observe(el);
    }
    report();
  };
  const portals = new MutationObserver(scan);
  portals.observe(document.body, { childList: true });
  scan();
  return () => {
    portals.disconnect();
    moves.disconnect();
    sizes.disconnect();
  };
}

/**
 * Once the frame with what's changed now is painted: as the next one starts (a task after it can wait behind the app's work
 * for frames on end). What it returns cancels it.
 */
function afterPaint(run: () => void) {
  let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(run)));
  return () => cancelAnimationFrame(frame);
}

/** Which BrowserView last showed each tab's page: a late hide from one gone mustn't hide it from the one there now. */
const showing = new Map<string, object>();

/**
 * Keep the page aligned with its box. An unrelated popup leaves the native view alone. The native view is drawn the moment
 * it's told, over whatever the window shows then; the window's frame only once it's laid out and painted, which takes a while
 * for a long chat. So it's shown once the frame with its box is painted, never over the tab before; and hidden once the frame
 * without it is, never leaving a hole in the tab going. Only a box moved while it's shown takes it along at once. One still
 * loading comes later yet, once it's painted (main/browserPaint.ts).
 */
function showBrowser(id: string, el: HTMLElement) {
  const self = {};
  /** What the native view was last told. */
  let mode: ReturnType<typeof pageMode> = "hidden";
  let uncover: ReturnType<typeof coverPage> | undefined;
  /** A change on its way, once the frame now is painted: the box read as it's made. */
  let pending: { to: "live" | "hidden"; cancel: () => void } | undefined;
  const tell = (next: "live" | "hidden") => {
    mode = next;
    const r = el.getBoundingClientRect();
    if (next === "live") showing.set(id, self);
    return api.browserBounds(id, next === "live" ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
  };
  const later = (to: "live" | "hidden") => {
    const cancel = afterPaint(() => {
      pending = undefined;
      void tell(to);
    });
    pending = { to, cancel };
  };
  const update = (resized: boolean) => {
    const next = pageMode(el.getBoundingClientRect());
    if (pending?.to === next) return;
    pending?.cancel();
    pending = undefined;
    if (next === mode && !(resized && next === "live")) return;
    if (next === "covered") {
      mode = next;
      uncover = coverPage(id, el);
    } else if (mode === "covered") {
      // Its last frame fills its box meanwhile.
      uncover?.(tell(next));
      uncover = undefined;
    } else if (mode === next) void tell(next);
    else later(next);
  };
  const stop = watchPortals(() => update(false));
  const resize = () => update(true);
  const observer = new ResizeObserver(resize);
  observer.observe(el);
  // Resizing the sidebar or the chat can move the page without resizing it; the main area or the chat resizes then.
  const main = el.closest(".main");
  for (const moved of [main, main?.querySelector(".main-pane")]) if (moved) observer.observe(moved);
  window.addEventListener("resize", resize);
  return () => {
    pending?.cancel();
    stop();
    observer.disconnect();
    window.removeEventListener("resize", resize);
    uncover?.();
    const hide = () => {
      if ((showing.get(id) ?? self) !== self) return;
      showing.delete(id);
      void api.browserBounds(id, null);
    };
    if (mode === "live") afterPaint(hide);
    else hide();
  };
}

/**
 * A browser tab's toolbar and the box its page goes in, beside `chat` (null, none of the app's). Its find's bar (`find`,
 * docs/design.md, Find) in a bar of its own between them, the page moved down for it: nothing of the app's can be drawn over
 * the page.
 */
export function BrowserView({ id, chat, onBehind, visible, find }: { id: string; chat: string | null; /** A preview picked while it's empty, to open in a tab behind. */ onBehind: (preview: string) => void; visible: boolean; find?: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const page = useBrowserState(id);
  const blank = !page?.url || page.url === "about:blank";
  // What's typed in the address bar while it has the focus; else it shows the page's address.
  const [typed, setTyped] = useState<string | null>(null);
  const address = typed ?? (blank ? "" : page.url);
  // One on its way too, before its address is known (a preview's, its server starting).
  const showPage = visible && (!blank || !!page?.loading);
  useLayoutEffect(() => {
    if (!showPage || !viewport.current) return;
    return showBrowser(id, viewport.current);
  }, [showPage, id]);

  return (
    <div className="browser-view">
      <form
        className="bar pane-header browser-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (!address.trim()) return;
          setTyped(null);
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          void api.browserNavigate(id, address).catch(() => {});
        }}
      >
        <BarButton label="Back" disabled={!page?.canGoBack} onClick={() => void api.browserBack(id)}><ArrowLeft size={16} /></BarButton>
        <BarButton label="Forward" disabled={!page?.canGoForward} onClick={() => void api.browserForward(id)}><ArrowRight size={16} /></BarButton>
        <BarButton label="Reload" disabled={blank} onClick={() => void api.browserReload(id)}>{page?.loading ? <LoaderCircle size={16} className="spin" /> : <RotateCw size={16} />}</BarButton>
        <input
          className="input browser-address"
          aria-label="Address"
          placeholder="Search or enter a URL"
          value={address}
          spellCheck={false}
          onFocus={(e) => {
            setTyped(address);
            e.currentTarget.select();
          }}
          onBlur={() => setTyped(null)}
          onChange={(e) => setTyped(e.target.value)}
        />
      </form>
      {find && <div className="bar browser-find">{find}</div>}
      <div className="browser-viewport" ref={viewport} data-page={showPage || undefined}>
        {page && <Meanwhile id={id} chat={chat} page={page} blank={blank} onBehind={onBehind} />}
      </div>
    </div>
  );
}

/**
 * What's in the box while no page is over it: a page on its way (a preview's server starting, an app drawing itself), the cube,
 * once that's taken a moment, then a picture of the page for that to fade out over; an empty tab, what goes in it.
 */
function Meanwhile({ id, chat, page, blank, onBehind }: { id: string; chat: string | null; page: BrowserState; blank: boolean; onBehind: (preview: string) => void }) {
  if (blank && !page.loading) return <LinkedPreviews tab={id} chat={chat} onBehind={onBehind} />;
  if (!page.waiting) return null;
  if (page.still) return <img src={page.still} alt="" />;
  return <PageLoading label="Loading the page"><VoidBraille /></PageLoading>;
}

function BarButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="icon-button" aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>;
}
