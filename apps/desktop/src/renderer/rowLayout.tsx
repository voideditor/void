import clsx from "clsx";
import { PanelRight } from "lucide-react";
import { useLayoutEffect, type RefObject } from "react";
import type { GroupImperativeHandle, Layout } from "react-resizable-panels";
import { platform } from "./api";
import type { Shell } from "./shell";
import { SIDE_WIDTH } from "./SideChats";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";

type Toggle = { shown: boolean; onToggle: () => void };

/**
 * The side panel's button (docs/design.md, The side column), in the window's top right corner: in the column beside the
 * chat's bar while it's shown, else in the chat's header; pressed while it's shown, its tooltip its name and keys.
 */
export function PanelToggles({ side: { shown, onToggle } }: { side: Toggle }) {
  return (
    <div className="panel-toggles">
      <Tip label={<>Side panel<Keys keys={platform === "darwin" ? "⌥⌘B" : "Ctrl+Alt+B"} className="tip-keys" /></>} side="bottom">
        <button type="button" className={clsx("icon-button", shown && "on")} aria-label="Side panel" aria-pressed={shown} onClick={onToggle}>
          <PanelRight size={16} />
        </button>
      </Tip>
    </div>
  );
}

/** The row's layout as it's kept: the column its tab's share of the row (a percent, as the window's resizing keeps it), the chat the rest. */
function keptLayout(now: Layout, sideSize: number | undefined): Layout {
  const side = now.side === undefined ? 0 : sideSize ?? SIDE_WIDTH;
  return { chat: 100 - side, ...(now.side !== undefined && { side }) };
}

/**
 * The chat's row's widths as they're kept (docs/design.md, The side column; keptLayout), set before the frame as another tab
 * shows, the column's sized, or it's shown or hidden (`panels`, what the row has: laid out anew for them first).
 */
export function useRowWidths(group: RefObject<GroupImperativeHandle | null>, panels: string, { sideKey, sideShown, sideSize }: Shell) {
  useLayoutEffect(() => {
    const handle = group.current;
    const now = handle?.getLayout() ?? {};
    // Only for the panels it's showing, once it's laid out for them.
    if (!handle || (now.side !== undefined) !== sideShown) return;
    const next = keptLayout(now, sideSize);
    if (Object.entries(next).some(([id, size]) => Math.abs((now[id] ?? -1) - size) > 0.01)) handle.setLayout(next);
  }, [group, panels, sideKey, sideShown, sideSize]);
}
