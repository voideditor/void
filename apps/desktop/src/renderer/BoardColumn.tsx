import clsx from "clsx";
import { PanelLeft, PanelRight } from "lucide-react";
import { useLayoutEffect, useMemo, type RefObject } from "react";
import { Panel, Separator, type GroupImperativeHandle, type PanelImperativeHandle } from "react-resizable-panels";
import { isSideChat, type AppState } from "../shared/types";
import { platform } from "./api";
import { Kanban, type Scope } from "./Kanban";
import { seenBeside } from "./seen";
import type { Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";

/** The board's state: no side chats, which are no task's rows (docs/design.md, A side chat). */
export const boardState = (state: AppState): AppState => (state.threads.some(isSideChat) ? { ...state, threads: state.threads.filter((t) => !isSideChat(t)) } : state);

/** The board panel's width till it's dragged (px): kept as the window's resized, as the sidebar's is. */
const BOARD_WIDTH = 280;

/** Each panel's button: its name (its tooltip, with its keys), and its icon. */
const TOGGLES = {
  board: { label: "Board panel", keys: platform === "darwin" ? "⌘B" : "Ctrl+B", icon: PanelLeft },
  side: { label: "Side panel", keys: platform === "darwin" ? "⌥⌘B" : "Ctrl+Alt+B", icon: PanelRight },
};

/**
 * A panel's button (docs/design.md, The side column; The board panel): the side panel's kept in the window's top right corner
 * (in the chat's header while the column's hidden, else in the column's bar); the board panel's at the right of the sidebar's
 * New task row.
 */
export function PanelToggle({ panel, shown, onToggle }: { panel: keyof typeof TOGGLES; shown: boolean; onToggle: () => void }) {
  const { label, keys, icon: Icon } = TOGGLES[panel];
  return (
    <div className={panel === "board" ? "board-toggle" : "panel-toggles"}>
      <Tip label={<>{label}<Keys keys={keys} className="tip-keys" /></>} side="bottom">
        <button type="button" className={clsx("icon-button", shown && "on")} aria-label={label} aria-pressed={shown} onClick={onToggle}>
          <Icon size={16} />
        </button>
      </Tip>
    </div>
  );
}

/**
 * The board panel (docs/design.md, The board panel), at the chat's left: the task's project's board as its page has it (its
 * Board tab's bar, its groups and rows), condensed: no title bar (the task's says where it is), no box (the task's own is
 * beside it), the task it's beside marked; a row clicked opens its task. The line at its right, dragged, sizes it.
 */
export function BoardColumn({ shell, panel, actions }: { shell: Shell; panel: RefObject<PanelImperativeHandle | null>; actions: ShellActions }) {
  const project = shell.state.projects.find((p) => p.id === shell.at?.projectId);
  // The task it's beside is seen (it's being looked at): its row never blue for the frames till that's saved.
  const boards = useMemo(() => seenBeside(boardState(shell.state), shell.thread), [shell.state, shell.thread]);
  const scope = useMemo((): Scope | null => (project ? { kind: "project", project } : null), [project]);
  return (
    <>
      <Panel id="board" panelRef={panel} defaultSize={`${shell.boardSize ?? BOARD_WIDTH}px`} minSize="220px" groupResizeBehavior="preserve-pixel-size">
        {scope && <Kanban state={boards} scope={scope} justMeFor={shell.justMeFor} actions={actions} composer={null} condensed current={shell.thread?.id ?? null} />}
      </Panel>
      <Separator className="split-handle" />
    </>
  );
}

/**
 * The board panel's width, the window's, in whole pixels (so the chat beside it is on them): dragged, it's put on the pixel it
 * was let go nearest, before the frame. Just shown, it's laid out at it already (its default).
 */
export function useBoardWidth(group: RefObject<GroupImperativeHandle | null>, panel: RefObject<PanelImperativeHandle | null>, { boardShown, boardSize }: Shell) {
  useLayoutEffect(() => {
    const handle = panel.current;
    if (!handle || !boardShown || group.current?.getLayout().board === undefined) return;
    const size = boardSize ?? BOARD_WIDTH;
    if (Math.abs(handle.getSize().inPixels - size) > 0.01) handle.resize(size);
  }, [group, panel, boardShown, boardSize]);
}
