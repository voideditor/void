import clsx from "clsx";
import { Maximize2, Minimize2, PanelRight } from "lucide-react";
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
 * chat's bar while it's shown, else in the chat's header; pressed while it's shown, its tooltip its name and keys. At its
 * left, while it's shown, Full screen: the column given all of the chat's room, then beside it again. Pressed, the focus stays
 * where it is: in what's being typed in, not on it, where a space would press it again.
 */
export function PanelToggles({ side: { shown, onToggle }, full }: { side: Toggle; full: Toggle }) {
  const fullLabel = full.shown ? "Exit full screen" : "Full screen";
  const FullIcon = full.shown ? Minimize2 : Maximize2;
  return (
    <div className="panel-toggles">
      {shown && (
        <Tip label={fullLabel} side="bottom">
          <button type="button" className="icon-button" aria-label={fullLabel} onMouseDown={(e) => e.preventDefault()} onClick={full.onToggle}>
            <FullIcon size={16} />
          </button>
        </Tip>
      )}
      <Tip label={<>Side panel<Keys keys={platform === "darwin" ? "⌥⌘B" : "Ctrl+Alt+B"} className="tip-keys" /></>} side="bottom">
        <button type="button" className={clsx("icon-button", shown && "on")} aria-label="Side panel" aria-pressed={shown} onClick={onToggle}>
          <PanelRight size={16} />
        </button>
      </Tip>
    </div>
  );
}

/** The row's layout as it's kept: the column its tab's share of the row (a percent, as the window's resizing keeps it), the chat the rest; full screen, the column alone. */
function keptLayout(now: Layout, sideSize: number | undefined): Layout {
  if (now.chat === undefined) return { side: 100 };
  const side = now.side === undefined ? 0 : sideSize ?? SIDE_WIDTH;
  return { chat: 100 - side, ...(now.side !== undefined && { side }) };
}

/**
 * The chat's row's widths as they're kept (docs/design.md, The side column; keptLayout), set before the frame as another tab
 * shows, the column's sized, or it's shown or hidden (`panels`, what the row has: laid out anew for them first).
 */
export function useRowWidths(group: RefObject<GroupImperativeHandle | null>, panels: string, { sideKey, sideShown, sideFull, sideSize }: Shell) {
  useLayoutEffect(() => {
    const handle = group.current;
    const now = handle?.getLayout() ?? {};
    // Only for the panels it's showing, once it's laid out for them.
    if (!handle || (now.side !== undefined) !== sideShown || (now.chat === undefined) !== sideFull) return;
    const next = keptLayout(now, sideSize);
    if (Object.entries(next).some(([id, size]) => Math.abs((now[id] ?? -1) - size) > 0.01)) handle.setLayout(next);
  }, [group, panels, sideKey, sideShown, sideFull, sideSize]);
}
