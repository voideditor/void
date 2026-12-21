import { ArrowLeft, ArrowRight, LoaderCircle, RotateCw } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { useBrowserState } from "./queries";
import { EmptyState } from "./ui/EmptyState";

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

/** Keep the page aligned with its box. An unrelated popup leaves the native view alone. */
function showBrowser(id: string, el: HTMLElement) {
  let mode: ReturnType<typeof pageMode> | undefined;
  let uncover: ReturnType<typeof coverPage> | undefined;
  const update = (resized: boolean) => {
    const r = el.getBoundingClientRect();
    const next = pageMode(r);
    if (next === mode && !(resized && next === "live")) return;
    mode = next;
    if (mode === "covered") {
      uncover = coverPage(id, el);
      return;
    }
    const restored = api.browserBounds(id, mode === "live" ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
    uncover?.(restored);
    uncover = undefined;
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
    stop();
    observer.disconnect();
    window.removeEventListener("resize", resize);
    uncover?.();
    void api.browserBounds(id, null);
  };
}

/**
 * A browser tab's toolbar and the box its page goes in. Its find's bar (`find`, docs/design.md, Find) at the toolbar's end,
 * its address narrowed for it: nothing of the app's can be drawn over the page.
 */
export function BrowserView({ id, visible, find }: { id: string; visible: boolean; find?: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null);
  const page = useBrowserState(id);
  const blank = !page?.url || page.url === "about:blank";
  // What's typed in the address bar while it has the focus; else it shows the page's address.
  const [typed, setTyped] = useState<string | null>(null);
  const address = typed ?? (blank ? "" : page.url);
  const showPage = visible && !blank;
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
        {find}
      </form>
      {/* A page on its way (a preview's server starting) shows nothing meanwhile; only an empty tab says what goes in it. */}
      <div className="browser-viewport" ref={viewport} data-page={showPage || undefined}>
        {blank && !page?.loading && <EmptyState>No page open</EmptyState>}
      </div>
    </div>
  );
}

function BarButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="icon-button" aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>;
}
