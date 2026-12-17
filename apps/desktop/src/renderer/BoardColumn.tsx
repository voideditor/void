import clsx from "clsx";
import { LayoutList, PanelRight } from "lucide-react";
import { useLayoutEffect, useMemo, type ReactNode, type RefObject } from "react";
import { Panel, Separator, type GroupImperativeHandle, type Layout, type PanelImperativeHandle } from "react-resizable-panels";
import { isSideChat, type AppState } from "../shared/types";
import { platform } from "./api";
import { Kanban, type Scope } from "./Kanban";
import { seenBeside } from "./seen";
import type { Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { SIDE_WIDTH } from "./SideChats";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";

/** The board's state: no side chats, which are no task's rows (docs/design.md, A side chat). */
export const boardState = (state: AppState): AppState => (state.threads.some(isSideChat) ? { ...state, threads: state.threads.filter((t) => !isSideChat(t)) } : state);

/** The board panel's width till it's dragged (px): kept as the window's resized, as the sidebar's is. */
const BOARD_WIDTH = 280;

/** Each panel's button: its name (its tooltip, with its keys), and its icon. */
const TOGGLES = {
  board: { label: "Board panel", keys: platform === "darwin" ? "⌘B" : "Ctrl+B", icon: LayoutList },
  side: { label: "Side panel", keys: platform === "darwin" ? "⌥⌘B" : "Ctrl+Alt+B", icon: PanelRight },
};

type Toggle = { shown: boolean; onToggle: () => void };

/** A panel's button: pressed while its panel's shown; its tooltip its name and keys. */
function PanelToggle({ panel, shown, onToggle }: Toggle & { panel: keyof typeof TOGGLES }) {
  const { label, keys, icon: Icon } = TOGGLES[panel];
  return (
    <Tip label={<>{label}<Keys keys={keys} className="tip-keys" /></>} side="bottom">
      <button type="button" className={clsx("icon-button", shown && "on")} aria-label={label} aria-pressed={shown} onClick={onToggle}>
        <Icon size={16} />
      </button>
    </Tip>
  );
}

/**
 * The panels' buttons (docs/design.md, The side column; The board panel), kept together in the window's top right corner: in
 * the board panel's bar while it's shown, else in the column beside the chat's while that is, else in the chat's header; the
 * board panel's (with a board: `board`, the board's icon) just right of the side panel's.
 */
export function PanelToggles({ board, side }: { board: Toggle | null; side: Toggle }) {
  return (
    <div className="panel-toggles">
      <PanelToggle panel="side" {...side} />
      {board && <PanelToggle panel="board" {...board} />}
    </div>
  );
}

/**
 * The board panel (docs/design.md, The board panel), at the window's right, after the column beside the chat: the task's project's
 * board as its page has it (its Board tab's bar, the panels' buttons at its right while they're there: `toggles`; its groups
 * and rows), condensed: no title bar (the task's says where it is), no box (the task's own is beside it), the task it's
 * beside marked; a row clicked opens its task. The line at its left, dragged, sizes it.
 */
export function BoardColumn({ shell, panel, actions, toggles }: { shell: Shell; panel: RefObject<PanelImperativeHandle | null>; actions: ShellActions; toggles: ReactNode }) {
  const project = shell.state.projects.find((p) => p.id === shell.at?.projectId);
  // The task it's beside is seen (it's being looked at): its row never blue for the frames till that's saved.
  const boards = useMemo(() => seenBeside(boardState(shell.state), shell.thread), [shell.state, shell.thread]);
  const scope = useMemo((): Scope | null => (project ? { kind: "project", project } : null), [project]);
  return (
    <>
      <Separator className="board-handle" />
      <Panel id="board" panelRef={panel} defaultSize={`${shell.boardSize ?? BOARD_WIDTH}px`} minSize="220px" groupResizeBehavior="preserve-pixel-size">
        {scope && <Kanban state={boards} scope={scope} justMeFor={shell.justMeFor} actions={actions} composer={null} condensed current={shell.thread?.id ?? null} bar={toggles} />}
      </Panel>
    </>
  );
}

/**
 * The row's layout as it's kept, for the panels it has now (`now`): the board panel's its width, the window's (its pixels, as a
 * percent of `room`); the rest the chat's and the column's, the column's its tab's share of it (a percent, as the window's
 * resizing keeps it), the chat the rest.
 */
function keptLayout(now: Layout, room: number, { sideSize, boardSize }: Pick<Shell, "sideSize" | "boardSize">): Layout {
  const board = now.board === undefined || room <= 0 ? 0 : ((boardSize ?? BOARD_WIDTH) * 100) / room;
  const rest = 100 - board;
  const side = now.side === undefined ? 0 : (rest * (sideSize ?? SIDE_WIDTH)) / 100;
  return { chat: rest - side, ...(now.board !== undefined && { board }), ...(now.side !== undefined && { side }) };
}

/**
 * The room the row's panels have, what the library's percents are of: their pixels together, as they're drawn (right as the
 * row's first drawn, before the library's measured it: its own pixels are wrong till then).
 */
const roomOf = (row: HTMLElement | null) => [...(row?.children ?? [])].reduce((sum, el) => (el.hasAttribute("data-panel") ? sum + el.getBoundingClientRect().width : sum), 0);

/**
 * The chat's row's widths as they're kept (docs/design.md, The side column; The board panel; keptLayout), set before the frame
 * as another tab shows, either panel's sized, or its panels change (`panels`, what they are: either shown or hidden, the row
 * laid out anew for them first); the board panel's in whole pixels (dragged, put on the one it was let go nearest). `row`, the
 * row's element.
 */
export function useRowWidths(group: RefObject<GroupImperativeHandle | null>, row: RefObject<HTMLDivElement | null>, panels: string, { sideKey, sideShown, sideSize, boardShown, boardSize }: Shell) {
  useLayoutEffect(() => {
    const handle = group.current;
    const now = handle?.getLayout() ?? {};
    const has = (id: string) => now[id] !== undefined;
    // Only for the panels it's showing, once it's laid out for them.
    if (!handle || has("side") !== sideShown || has("board") !== boardShown) return;
    const next = keptLayout(now, roomOf(row.current), { sideSize, boardSize });
    if (Object.entries(next).some(([id, size]) => Math.abs((now[id] ?? -1) - size) > 0.01)) handle.setLayout(next);
  }, [group, row, panels, sideKey, sideShown, sideSize, boardShown, boardSize]);
}
