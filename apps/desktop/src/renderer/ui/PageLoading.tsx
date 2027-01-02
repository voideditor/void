import { LoaderCircle } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
/** How long it takes to fade out, as the opening screen's does (main.tsx LOADER_FADE). */
const FADE = 200;
/** Fainter than this, it hadn't been seen yet: most waits are over sooner. */
const SEEN = 0.05;

/**
 * A page's content on its way (docs/design.md, Page loading): in its middle a small spinner, or `children`, once that's taken a
 * moment (at once, `late`: it has already). It fades out over what it waited for, as that's there; `whole`, that's another page
 * in place of the one it's on (a project, made).
 */
export function PageLoading({ label, late = false, whole = false, children = <LoaderCircle size={14} className="spin" /> }: { label: string; late?: boolean; whole?: boolean; children?: ReactNode }) {
  const loader = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const [el, inside] = [loader.current, mark.current];
    return () => {
      if (el && inside) leave(el, inside, whole);
    };
  }, [whole]);
  return (
    <div ref={loader} className="page-loading" role="status" aria-label={label} data-late={late || undefined}>
      <span ref={mark} className="page-loading-mark">{children}</span>
    </div>
  );
}

/**
 * The mark of a loader that's going, left fading where it was: over the window (or Settings, over that), as its own page is
 * drawn anew under it. Not if that page goes with it (another tab or chat shown), unless it was to (`whole`): then it's just gone.
 */
function leave(loader: HTMLElement, mark: HTMLElement, whole: boolean): void {
  const page = loader.parentElement;
  const opacity = Number(getComputedStyle(loader).opacity);
  if (!page?.isConnected || opacity < SEEN || reducedMotion.matches) return;
  const { left, top } = mark.getBoundingClientRect();
  // Moved, not put there anew, its spinner goes on turning.
  (loader.closest(".page") ?? document.body).moveBefore(mark, null);
  mark.classList.add("left");
  Object.assign(mark.style, { left: `${left}px`, top: `${top}px` });
  const gone = () => mark.remove();
  mark.animate([{ opacity }, { opacity: 0 }], { duration: FADE, easing: "ease-in", fill: "forwards" }).finished.then(gone, gone);
  // Known once what's drawn now is all in the page, before it's painted.
  queueMicrotask(() => {
    if (!whole && !page.isConnected) gone();
  });
}
