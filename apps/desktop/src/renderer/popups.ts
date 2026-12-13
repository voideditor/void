import { createContext, useContext } from "react";

/** Where a menu or tooltip opened inside it stays: the chat's pane, clear of the browser beside it (a view drawn over the page). */
export const PopupBoundary = createContext<Element | null>(null);

/** How far a menu's rows are from its edge (its padding and border): what opens beside a row is placed from the menu's edge. */
export const MENU_INSET = 5;

export function usePopupBounds(): { collisionBoundary?: Element; collisionPadding: number } {
  const boundary = useContext(PopupBoundary);
  return boundary ? { collisionBoundary: boundary, collisionPadding: 8 } : { collisionPadding: 8 };
}
