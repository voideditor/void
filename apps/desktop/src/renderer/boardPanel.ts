import { useEffect, useState } from "react";
import type { AppState } from "../shared/types";

/** The board panel (docs/design.md, The board panel): shown or not, and its width once it's dragged (px). */
interface BoardSide {
  open: boolean;
  size?: number;
}

const STORAGE = "board-panel";

/** As it was left, after a restart too; at first, shown. */
function saved(): BoardSide {
  try {
    const was: unknown = JSON.parse(localStorage.getItem(STORAGE) ?? "null");
    if (typeof was !== "object" || was === null || !("open" in was) || typeof was.open !== "boolean") return { open: true };
    return "size" in was && typeof was.size === "number" ? { open: was.open, size: was.size } : { open: was.open };
  } catch {
    return { open: true };
  }
}

/**
 * The board panel at the left of a chat, on a chat's page (`onChat`) in a project (`projectId`): one for the window, shown
 * or hidden, and its width, beside every chat alike; toggled (its button in the sidebar, ⌘B) or dragged, so from then on.
 */
export function useBoardPanel(state: AppState, onChat: boolean, projectId: string | null) {
  const [board, setBoard] = useState(saved);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE, JSON.stringify(board));
    } catch {
      // Kept until the app quits, then.
    }
  }, [board]);
  const canBoard = onChat && state.projects.some((p) => p.id === projectId);
  const boardShown = canBoard && board.open;
  return {
    canBoard,
    boardShown,
    boardSize: board.size,
    toggleBoard: () => {
      if (canBoard) setBoard((was) => ({ ...was, open: !was.open }));
    },
    /** Its width, dragged (whole px). */
    sizeBoard: (size: number) => setBoard((was) => (was.size === size ? was : { ...was, size })),
  };
}
