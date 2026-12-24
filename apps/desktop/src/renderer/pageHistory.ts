import { useCallback, useLayoutEffect, useMemo, useRef, type SetStateAction } from "react";
import { lookup, sessionIdOf } from "../shared/sessions";
import type { AppState } from "../shared/types";
import { nameOf } from "./BoardSections";
import { restoreOf } from "./boardStatus";
import { agentKey } from "./ChatTabs";
import type { useReadFirst } from "./readFirst";
import type { View } from "./shell";

/**
 * The view picked (none till one is: the first project's board); the pages shown before it, and those gone back from, the
 * nearest first.
 */
export interface Nav {
  view: View | null;
  past: View[];
  next: View[];
}

/** Which way: back, or forward. */
export type Way = "past" | "next";

/**
 * Which page a view shows (docs/design.md, Back and forward): each session's its own, one that's another's tab too; a person's,
 * in a project or in every one's; a bot's; a board's, wherever its box starts a session.
 */
function pageOf(view: View): string {
  switch (view.kind) {
    case "thread":
      return view.threadId;
    // A shared session has its own chat's ID (main/cloudSync.ts).
    case "remote":
      return view.chatId ?? view.taskId;
    case "agent":
      return agentKey(view.thread);
    case "person":
      return `person:${view.projectId ?? ""}:${view.personId}`;
    case "bot":
      return view.botId;
    case "new":
      return `board:${view.target.projectId ?? ""}`;
    case "all":
      return "boards";
    case "making-project":
      return view.key;
  }
}

/** Whether a page can be gone to now: not one that's deleted, archived (Settings has it), or another team's (till it's shown). */
function there(state: AppState, view: View): boolean {
  const inProject = (id: string | null) => id === null || state.projects.some((p) => p.id === id);
  switch (view.kind) {
    case "thread": {
      const chat = state.threads.find((t) => t.id === view.threadId);
      return !!chat && inProject(chat.projectId) && !restoreOf(state, chat);
    }
    case "remote":
      return state.remoteTasks.some((t) => t.id === view.taskId);
    case "person":
      return inProject(view.projectId) && nameOf(state, view.personId) !== null;
    case "bot":
      return state.bots.some((b) => b.id === view.botId);
    case "agent":
      return inProject(view.projectId);
    case "new":
      return inProject(view.target.projectId);
    case "all":
      return true;
    // Once it's made, its board takes its place.
    case "making-project":
      return false;
  }
}

/** The nearest of `pages` that can be gone to from `shown`: never that page again, next to itself once one between them is gone. */
const nearest = (state: AppState, pages: View[], shown: View) => pages.find((view) => pageOf(view) !== pageOf(shown) && there(state, view)) ?? null;

/** Where the sidebar's Back and Forward (PageNav) go from the page shown, if anywhere. */
export interface PageHistory {
  behind: View | null;
  ahead: View | null;
}

/** All projects' board while it's the last board shown (none once another is): a page opened from it says so in its title bar. */
function lastAll(view: View, past: View[]) {
  const board = [view, ...past].find((v) => v.kind === "new" || v.kind === "all");
  return board?.kind === "all" ? board : null;
}

/** A view's session, by its own chat's ID (a teammate's, its own), whichever of its tabs it shows; none for any other page. */
function sessionOf(state: AppState, view: View): string | null {
  if (view.kind === "remote") return view.taskId;
  const chat = view.kind === "thread" ? state.threads.find((t) => t.id === view.threadId) : undefined;
  return chat ? sessionIdOf(chat, lookup(state.threads)) : null;
}

/** The person's page the session shown was opened from, whichever of its tabs shows: its title bar says so (PageTitle.tsx). */
function personBehind(state: AppState, view: View, past: View[]) {
  const session = sessionOf(state, view);
  const from = session === null ? undefined : past.find((v) => sessionOf(state, v) !== session);
  return from?.kind === "person" ? from : null;
}

/** The pages viewed, gone back and forward through as a browser's: `view`, the one drawn, and those before and after it. */
export function usePageHistory(state: AppState, view: View, { nav, navNow, setNav }: ReturnType<typeof useReadFirst>) {
  const drawn = useRef({ state, view, nav });
  useLayoutEffect(() => {
    drawn.current = { state, view, nav };
  });
  /** The page left for another: the one drawn (a board, say, in the place of a bot that's gone), or the one asked for since. */
  const leaving = useCallback((was: Nav) => (was.view && was !== drawn.current.nav ? was.view : drawn.current.view), []);
  /** A view shown: the same page's, in its place; another's, after it, with nothing to go forward to. */
  const setView = useCallback(
    (to: SetStateAction<View | null>) =>
      setNav((was) => {
        const next = typeof to === "function" ? to(was.view) : to;
        if (next === was.view) return was;
        // None: what was shown is gone (its project deleted).
        if (!next) return { ...was, view: next };
        const from = leaving(was);
        return pageOf(next) === pageOf(from) ? { ...was, view: next } : { view: next, past: [from, ...was.past], next: [] };
      }),
    [setNav, leaving],
  );
  /** The page Back or Forward goes to: from the one asked for last, so pressed again before that's drawn, it goes on past it. */
  const pageTo = useCallback((way: Way) => nearest(drawn.current.state, navNow()[way], leaving(navNow())), [navNow, leaving]);
  /** Back or forward to a page (pageTo's), shown `as` it is now: those passed over on the way, gone since, are then the other way. */
  const stepTo = useCallback(
    (way: Way, page: View, as: View) =>
      setNav((was) => {
        const at = was[way].indexOf(page);
        if (at < 0) return was;
        const passed = [...was[way].slice(0, at).reverse(), leaving(was)];
        const on = was[way].slice(at + 1);
        return way === "past" ? { view: as, past: on, next: [...passed, ...was.next] } : { view: as, past: [...passed, ...was.past], next: on };
      }),
    [setNav, leaving],
  );
  const allBoard = useMemo(() => lastAll(view, nav.past), [view, nav.past]);
  const fromPerson = useMemo(() => personBehind(state, view, nav.past), [state, view, nav.past]);
  // The same object while the state and the pages are, so the sidebar isn't drawn again for anything else.
  const history = useMemo((): PageHistory => ({ behind: nearest(state, nav.past, view), ahead: nearest(state, nav.next, view) }), [state, view, nav]);
  return { setView, pageTo, stepTo, allBoard, fromPerson, history };
}
