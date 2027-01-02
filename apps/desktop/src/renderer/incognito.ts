import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Just me, a board's (a project's, or All projects'): the next task sent from it isn't shared with the team. Sending it turns
 * Just me off, and so does leaving the board for another page or board (the user's call, Dec 18: "if i navigate away to other
 * page it should turn just me off"); held only while the app's open.
 */
const on = new Set<string>();
const listeners = new Set<() => void>();

export function setIncognito(board: string, value: boolean): void {
  if (value === on.has(board)) return;
  if (value) on.add(board);
  else on.delete(board);
  for (const changed of listeners) changed();
}

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => void listeners.delete(changed);
};

export const isIncognito = (board: string | null | undefined): boolean => !!board && on.has(board);
export const useIncognito = (board: string | undefined): boolean => useSyncExternalStore(subscribe, () => isIncognito(board));

/** The board shown (`board`, null on any other page): the one left has Just me turned off. */
export function useIncognitoLeft(board: string | null): void {
  const shown = useRef(board);
  useEffect(() => {
    if (shown.current && shown.current !== board) setIncognito(shown.current, false);
    shown.current = board;
  }, [board]);
}
