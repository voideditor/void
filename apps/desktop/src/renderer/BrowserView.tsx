import { ArrowLeft, ArrowRight, LoaderCircle, RotateCw } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { useBrowserState } from "./queries";
import { EmptyState } from "./ui/EmptyState";

/**
 * A browser tab's toolbar, and the box its page goes in: the page is a separate web view the main process lays over that box,
 * so it's told where the box is.
 */
export function BrowserView({ id, visible }: { id: string; visible: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const page = useBrowserState(id);
  const blank = !page?.url || page.url === "about:blank";
  // What's typed in the address bar while it has the focus; else it shows the page's address.
  const [typed, setTyped] = useState<string | null>(null);
  const address = typed ?? (blank ? "" : page.url);

  // Until a page loads, the box shows a hint instead.
  const showPage = visible && !blank;
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !showPage) {
      void api.browserBounds(id, null);
      return;
    }
    const report = () => {
      const r = el.getBoundingClientRect();
      void api.browserBounds(id, r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    // Resizing the sidebar or the chat can move the page without resizing it; the main area or the chat resizes then.
    const main = el.closest(".main");
    for (const moved of [main, main?.querySelector(".main-pane")]) if (moved) observer.observe(moved);
    window.addEventListener("resize", report);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", report);
      void api.browserBounds(id, null);
    };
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
      {/* A page on its way (a preview's server starting) shows nothing meanwhile; only an empty tab says what goes in it. */}
      <div className="browser-viewport" ref={viewport}>{blank && !page?.loading && <EmptyState>Pages you or the agent open show here</EmptyState>}</div>
    </div>
  );
}

function BarButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="icon-button" aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>;
}
