import { useState } from "react";
import type { AppState } from "../shared/types";

/** A tab's board panel (docs/design.md, The board panel): shown or not, and its width once it's dragged (px). */
interface BoardSide {
  open: boolean;
  size?: number;
}

/** Shown till it's toggled beside a task's chat in a project (its own, an agent's, one a box just started); else hidden. */
function firstOpen({ projects, threads }: AppState, key: string): boolean {
  const chat = threads.find((t) => t.id === key);
  return !!chat && !chat.sideOf && projects.some((p) => p.id === chat.projectId);
}

/**
 * The board panel at the left of the chat shown (`key`, its sideKey: each tab's its own, as its column beside it is), on a
 * chat's page (`onChat`) in a project (`projectId`): shown or not, and its width; toggled (its button, ⌘B) or dragged,
 * that tab's from then on.
 */
export function useBoardPanel(state: AppState, onChat: boolean, projectId: string | null, key: string) {
  const [boards, setBoards] = useState<Readonly<Record<string, BoardSide>>>({});
  const canBoard = onChat && state.projects.some((p) => p.id === projectId);
  const board = boards[key] ?? { open: firstOpen(state, key) };
  const boardShown = canBoard && board.open;
  const change = (next: Partial<BoardSide>) => setBoards((all) => ({ ...all, [key]: { ...(all[key] ?? board), ...next } }));
  return {
    canBoard,
    boardShown,
    boardSize: board.size,
    toggleBoard: () => {
      if (canBoard) change({ open: !boardShown });
    },
    /** Its width, dragged (whole px). */
    sizeBoard: (size: number) => {
      if (board.size !== size) change({ size });
    },
  };
}
