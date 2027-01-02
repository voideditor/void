import { ChevronLeft, ChevronRight } from "lucide-react";
import { createContext, useContext, useState, type ReactNode } from "react";
import { ActivityDot } from "./stateIcons";

/** One thing asked: an ask (`ask`, its key), and which of its questions, where it asks several. */
export type Page = { ask: string; question: number };

/** Where the one shown is among all that waits on the user, and going to the one before or after it; null, it's the only one. */
export const AskPlace = createContext<{ at: number; of: number; go: (by: 1 | -1) => void } | null>(null);

/** The page shown, and where its ask's first page is among them; `away`, none to show since (all answered, or the chat not shown). */
type Shown = Page & { first: number; away?: boolean };

/** What to show: `front`'s ask, else the page shown till now, else the one now in its place, else the first. */
function pageOf(pages: Page[], at: Shown | null, front: string | undefined): Page | undefined {
  const wanted = front !== undefined && at?.ask !== front ? pages.find((p) => p.ask === front) : undefined;
  const kept = at ? pages.find((p) => p.ask === at.ask && p.question === at.question) : undefined;
  const after = at && !at.away ? pages[at.first] : undefined;
  return wanted ?? kept ?? after ?? pages[0];
}

/**
 * The page shown, kept as others come and go; answered, the one after it takes its place, else the first left. With none to
 * show it's kept, so a chat shown again shows the one it did (as it was left); any others that come, the first. `front`: the
 * ask to show now (a notification's).
 */
export function usePage(pages: Page[], front?: string): [Page | undefined, (page: Page) => void] {
  const [at, setAt] = useState<Shown | null>(null);
  const firstOf = (page: Page) => pages.findIndex((p) => p.ask === page.ask);
  const show = (page: Page) => setAt({ ...page, first: firstOf(page) });
  const page = pageOf(pages, at, front);
  // Kept where its ask now starts, so the one after it is known once it's answered.
  const same = !!page && !!at && !at.away && page.ask === at.ask && page.question === at.question && firstOf(page) === at.first;
  if (page && !same) show(page);
  else if (!page && at && !at.away) setAt({ ...at, away: true });
  return [page, show];
}

/**
 * Over the box, on nothing (the user's call, Dec 22: "needs an answer should not be part of that box but floating above it
 * freely"): what it waits on you for, then right after it the orange dot that says so (Mathew's call, Jan 1: "for needs an
 * answer and anything like it make orange dot goto immediate right of text, not to left"; first, before the words, from Andrew's
 * call of Dec 31; at the head's right end from Dec 24, as a row's still is), then `about`, a word more on it, quiet (when a chat
 * request was edited): after the dot, so the dot never moves as "Edited 6m ago" turns to "10m".
 */
export const AskHead = ({ what, about }: { what: string; about?: ReactNode }) => (
  <div className="asks-head">
    <span>{what}</span>
    <ActivityDot activity="asking" />
    {about && <span className="field-about">{about}</span>}
  </div>
);

/**
 * The box's last row (the user's calls, Dec 22: "the <n of N> should go in last row, skip/select on right in that row"): with more
 * than one thing asked, "‹ 1 of 3 ›" at its left to go between them ("should have <n of N> to slide between them", no strip of
 * them along its top); what answers the one shown at its right, its main one last. Past the last is the first, so neither arrow's
 * ever off.
 */
export function AskFoot({ children }: { children?: ReactNode }) {
  const place = useContext(AskPlace);
  if (!place && !children) return null;
  return (
    <div className="asks-foot">
      {place && (
        <span className="asks-place" role="group" aria-label="What’s asked">
          <button type="button" className="icon-button small" data-go={-1} aria-label="Previous" onClick={() => place.go(-1)}><ChevronLeft size={14} aria-hidden /></button>
          <span className="asks-count">{place.at + 1} of {place.of}</span>
          <button type="button" className="icon-button small" data-go={1} aria-label="Next" onClick={() => place.go(1)}><ChevronRight size={14} aria-hidden /></button>
        </span>
      )}
      {children && <span className="asks-buttons">{children}</span>}
    </div>
  );
}
