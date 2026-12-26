import { createLucideIcon, Search, SearchCheck, SearchSlash, SearchX, type LucideIcon } from "lucide-react";
import type { Review } from "../shared/types";
import { ActivityDot, IconIn, type Activity } from "./stateIcons";

/**
 * A PR review's verdict (Running, a PR review's Runs): a magnifier, checked once it passed the commit, crossed once it failed it,
 * slashed once it's canceled (a newer commit came); while it reviews, the at-work dot a session's row has, in an icon's room
 * (the user's call, Dec 22: "can we use the same pulsing loader for in-progress items that we use in the left sidebar").
 * Its place (IconIn) says which, and its words: where its row stays as it ends (a PR review's Runs), its verdict in the dot's place at once.
 */
const VERDICTS: Record<Exclude<Review["state"], "running">, [LucideIcon, string?]> = { none: [Search], passed: [SearchCheck, "Passed"], failed: [SearchX, "Failed"], canceled: [SearchSlash, "Canceled"] };
export function reviewerIcon(review: Review | undefined) {
  const verdict = review?.state ?? "none";
  if (verdict === "running") return <IconIn className="reviewer-icon state-icon" data-verdict={verdict} shows={verdict} icon={<ActivityDot activity="running" />} />;
  const [Icon, label] = VERDICTS[verdict];
  return <IconIn className="reviewer-icon state-icon" data-verdict={verdict} role={label ? "img" : undefined} aria-label={label} shows={verdict} icon={<Icon size={14} aria-hidden />} />;
}

/**
 * Repeats' (what the box makes, a session on a schedule; the board's Repeats rows): a media player's repeat, two arrows round
 * a rounded rectangle, their heads solid (the user's pick, Dec 20: 22 of the icon gallery, "use 22 repeats instead"; 24, a
 * square of them, a moment before; lucide's RotateCw till then, which stays the browser's Reload and an error's Retry).
 */
export const RepeatsIcon = createLucideIcon("Repeats", [
  ["path", { d: "M4 11.5V10a3.5 3.5 0 0 1 3.5-3.5h10", key: "top" }],
  ["path", { d: "M17.5 4.25 20.5 6.5 17.5 8.75Z", fill: "currentColor", key: "top-head" }],
  ["path", { d: "M20 12.5V14a3.5 3.5 0 0 1-3.5 3.5h-10", key: "bottom" }],
  ["path", { d: "M6.5 15.25 3.5 17.5 6.5 19.75Z", fill: "currentColor", key: "bottom-head" }],
]);

/**
 * A Repeats row's state (TaskRow's RowState), where a session's dot is: its arrows, and over them, only while it's for you, its
 * dot (`activity`), asking you (orange) or new to you (blue), never its agents at work (the user's calls, Dec 20: "repeats should
 * be able to have a status (read/unread, orange) which showsup in middle as a dot if present overlayed over status symbol"; "the
 * repeats shouldnt have a dot in it").
 */
function RepeatsState({ activity }: { activity: Activity | null }) {
  return (
    <span className="state-icon" data-state="recurring" role="img" aria-label="Repeats">
      <RepeatsIcon size={14} />
      {activity && <ActivityDot activity={activity} />}
    </span>
  );
}

/** The dot over a Repeats row's arrows: one for you alone, asking you, or new to you; not its agents at work. */
function overOf(state: Activity | "interrupted" | null, unread: boolean): Activity | null {
  if (state === "asking") return "asking";
  return unread ? "new" : null;
}

/** A Repeats row's state's icon, and what it shows (IconIn's `shows`, as a session's dot's: stateIcons.ts markOf). */
export const repeatsMarkOf = (state: Activity | "interrupted" | null, unread: boolean) => {
  const over = overOf(state, unread);
  return { shows: `recurring:${over ?? ""}`, icon: <RepeatsState activity={over} /> };
};
