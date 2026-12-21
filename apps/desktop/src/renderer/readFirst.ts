import { useCallback, useLayoutEffect, useRef, useState, type SetStateAction } from "react";
import type { AppState } from "../shared/types";
import { holdOnly, readNow } from "./chatMessages";
import type { AllBoard, View } from "./shell";
import { shownTabs, sideChatsOf, withChats, type Side } from "./sideTabs";

/** The view picked and the way back to it (shell.ts useNav). */
export type Nav = { view: View | null; allBoard: AllBoard | null; trail: View[]; ahead: View | null };
/** Each tab's column beside its chat, by its tab's key (shell.ts sideKey). */
type Sides = Readonly<Record<string, Side>>;
/** What the page shows: the view picked, and the columns beside its chats. */
type Shown = { nav: Nav; sides: Sides };

/** The chats a page shows: its chat, and the side chats in front in its column, if it's open. */
function chatsShown(state: AppState, { nav: { view }, sides }: Shown): string[] {
  if (view?.kind !== "thread") return [];
  const side = sides[view.threadId];
  const beside = side?.open ? shownTabs(withChats(side.panes, sideChatsOf(state.threads, view.threadId))).flatMap((t) => (t.kind === "chat" ? [t.id] : [])) : [];
  return [view.threadId, ...beside].filter((id) => state.threads.some((t) => t.id === id));
}

/**
 * What's shown (the view and the columns beside chats), changed with the messages of the chats it shows: the page holds them
 * only for the chats in use (chatMessages.ts), and has them all by the frame it shows a chat in, so each shows whole from its
 * first frame, never empty first, and in the frame whatever else asked for it changed (a row's project opened out in the
 * sidebar, say). Read ahead as what opens them is reached (pointed at, or by the keyboard: readAhead), they're there; else
 * (a key, Back, a notification) they're read at once.
 */
export function useReadFirst(state: AppState) {
  const [shown, setShown] = useState<Shown>({ nav: { view: null, allBoard: null, trail: [], ahead: null }, sides: {} });
  /** What was asked for last: the state's next, as changes are applied in turn. */
  const asked = useRef(shown);
  const stateNow = useRef(state);
  useLayoutEffect(() => {
    stateNow.current = state;
  });
  const show = useCallback(() => {
    const chats = chatsShown(stateNow.current, asked.current);
    holdOnly("shown", chats);
    for (const id of chats) readNow(id, "shown");
    setShown(asked.current);
  }, []);
  const setNav = useCallback(
    (change: (was: Nav) => Nav) => {
      const nav = change(asked.current.nav);
      if (nav === asked.current.nav) return;
      asked.current = { ...asked.current, nav };
      show();
    },
    [show],
  );
  const setSides = useCallback(
    (change: SetStateAction<Sides>) => {
      const sides = typeof change === "function" ? change(asked.current.sides) : change;
      if (sides === asked.current.sides) return;
      asked.current = { ...asked.current, sides };
      show();
    },
    [show],
  );
  return { nav: shown.nav, sides: shown.sides, setNav, setSides };
}
