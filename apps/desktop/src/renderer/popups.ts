import { createContext, useContext } from "react";

/**
 * The edge of its button a menu lines up with: the side of what the button's in that it's at. At its right (a row's ⋯, a
 * bar's last button), its right edge, the menu opening leftward; at its left, its left edge (docs/design.md, Menu).
 */
export type Align = "start" | "end";

/** Where a menu or tooltip opened inside it stays: the chat's pane, clear of the browser beside it (a view drawn over the page). */
export const PopupBoundary = createContext<Element | null>(null);

/** How near the window's edge (or the chat's pane's) a menu or tooltip comes: as near as a bar's last button, so one from it lines up with it. */
const EDGE = 6;

/** How far a menu's rows are from its edge (its padding and border): what opens beside a row is placed from the menu's edge. */
export const MENU_INSET = 5;

export function usePopupBounds(): { collisionBoundary?: Element; collisionPadding: number } {
  const boundary = useContext(PopupBoundary);
  return boundary ? { collisionBoundary: boundary, collisionPadding: EDGE } : { collisionPadding: EDGE };
}
