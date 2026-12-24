import { useCallback, useLayoutEffect, useRef, useState, type SetStateAction } from "react";
import type { AppState } from "../shared/types";
import { holdOnly, readNow, whenRead } from "./chatMessages";
import type { Nav } from "./pageHistory";
import { shownTabs, sideChatsOf, withChats, type Side } from "./sideTabs";

/** Each tab's column beside its chat, by its tab's key (shell.ts sideKey). */
type Sides = Readonly<Record<string, Side>>;
/** What the page shows: the view picked (and the pages before and after it), and the columns beside its chats. */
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
 * (a key, Back, a notification) they're read at once. But a long one's, not read ahead: that would freeze the window, so what's
 * shown stays till they're read, 150 ms at most, then its page shows, saying it's reading (docs/design.md, Page loading).
 */
export function useReadFirst(state: AppState) {
  const [shown, setShown] = useState<Shown>({ nav: { view: null, past: [], next: [] }, sides: {} });
  /** What was asked for last: the state's next, as changes are applied in turn. */
  const asked = useRef(shown);
  const stateNow = useRef(state);
  useLayoutEffect(() => {
    stateNow.current = state;
  });
  const show = useCallback(() => {
    const chats = chatsShown(stateNow.current, asked.current);
    holdOnly("shown", chats);
    const asking = asked.current;
    const reads = chats.flatMap((id) => (readNow(id, "shown") ? [] : (whenRead(id) ?? [])));
    if (reads.length === 0) return setShown(asking);
    void Promise.race([Promise.all(reads), new Promise((wait) => setTimeout(wait, 150))]).then(() => asked.current === asking && setShown(asking));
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
  /** The view asked for last, with its pages: `nav`'s next, while a long chat's being read. */
  const navNow = useCallback(() => asked.current.nav, []);
  return { nav: shown.nav, sides: shown.sides, navNow, setNav, setSides };
}
