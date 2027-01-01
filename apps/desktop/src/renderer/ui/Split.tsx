import { useCallback, useLayoutEffect, useRef } from "react";
import { Group, type GroupProps, type Layout } from "react-resizable-panels";

/**
 * The library's Group, its panes on whole pixels (docs/design.md, Aligned to the pixel): each pane is given its share of it as
 * the library lays it out (--share), which panels.css rounds the pane after its line to, the pane before the line taking the
 * rest, so both start on whole pixels, as everything in them. The layout itself stays the library's, in percents, as it's kept
 * (keptLayout) and as the window's resizing keeps it: only what's drawn is rounded.
 */
export function Split({ onLayoutChange, ...props }: Omit<GroupProps, "elementRef">) {
  const group = useRef<HTMLDivElement | null>(null);
  const laid = useRef<Layout>({});
  const share = useCallback(() => {
    for (const pane of group.current?.querySelectorAll<HTMLElement>(":scope > [data-panel]") ?? []) {
      const value = laid.current[pane.id] === undefined ? "" : `${laid.current[pane.id]}`;
      if (pane.style.getPropertyValue("--share") !== value) pane.style.setProperty("--share", value || null);
    }
  }, []);
  // Drawn again, too: a pane put in it while the layout's the same (a bot's run's pull request for another's) gets its share,
  // which the library, its layout unchanged, doesn't say again.
  useLayoutEffect(share);
  const laidOut = (layout: Layout) => {
    laid.current = layout;
    share();
    onLayoutChange?.(layout);
  };
  return <Group {...props} elementRef={group} onLayoutChange={laidOut} />;
}
