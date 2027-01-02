import { createLucideIcon, TriangleAlert } from "lucide-react";
import { Fragment, type ComponentProps, type ReactNode } from "react";

/** What a task's agents are doing, by its row's dot: at work (breathing), asking you, or done since you last looked. */
export type Activity = "running" | "asking" | "new";

/**
 * A session's schedule, wherever it's named (its mark, Schedule in its menus, the box's, the board's filter, an agent's card): a media
 * player's repeat, two arrows round a rounded rectangle, their heads solid, Mathew's pick for Repeats of Dec 20 (22 of the icon gallery,
 * "use 22 repeats instead"), back for what runs again by itself (his call, Dec 31: "for scheduled either use the one we were using a bit
 * back or custom make it"; lucide's Radio, a signal "no wifi-looking icon anywhere", till then). A PR bot's is the pull request's own.
 */
export const ScheduleIcon = createLucideIcon("Schedule", [
  ["path", { d: "M4 11.5V10a3.5 3.5 0 0 1 3.5-3.5h10", key: "top" }],
  ["path", { d: "M17.5 4.25 20.5 6.5 17.5 8.75Z", fill: "currentColor", key: "top-head" }],
  ["path", { d: "M20 12.5V14a3.5 3.5 0 0 1-3.5 3.5h-10", key: "bottom" }],
  ["path", { d: "M6.5 15.25 3.5 17.5 6.5 19.75Z", fill: "currentColor", key: "bottom-head" }],
]);

/**
 * A bot's robot, our own, drawn in the app's icon style: a squircle head (15.5 by 12, between a square and an oval, curved all
 * the way round: the user's pick, Dec 20, robot 20 of the icon gallery, made taller), an ear on each side, a short antenna with a
 * dot on it, two round eyes; round caps and joins, lucide's weight. Ears and round eyes so it reads as a robot's head at 14 (the
 * user's call, Dec 31: "the bot icon looks like shit"; a wide head on its stick, its eyes two short strokes, read as a power
 * button till then). Its head in its box's middle (12.5, as words' lowercase letters are beside it; the antenna light above:
 * the user's call, Dec 20, "review bot picker and icon dont seem v aligned properly"). Made a lucide icon, so it's drawn as
 * theirs are wherever a robot is (an agent's chat linked, a subagent's step).
 */
export const BotIcon = createLucideIcon("Bot", [
  ["path", { d: "M19.75 12.5C19.75 17.3 18.2 18.5 12 18.5C5.8 18.5 4.25 17.3 4.25 12.5C4.25 7.7 5.8 6.5 12 6.5C18.2 6.5 19.75 7.7 19.75 12.5Z", key: "head" }],
  ["path", { d: "M2.75 11.25v2.5M21.25 11.25v2.5", key: "ears" }],
  ["path", { d: "M12 6.5V4", key: "antenna" }],
  // Its dot a bit bigger than lucide's 1.5 (the user's call, Dec 20: "the dot on the antenna ought to be bit bigger").
  ["circle", { cx: "12", cy: "2.25", r: "1.7", fill: "currentColor", stroke: "none", key: "tip" }],
  ["circle", { cx: "9.25", cy: "12.5", r: "1.5", fill: "currentColor", stroke: "none", key: "left-eye" }],
  ["circle", { cx: "14.75", cy: "12.5", r: "1.5", fill: "currentColor", stroke: "none", key: "right-eye" }],
]);

/**
 * Reset (an invite link's, a folder's): VS Code's Discard All Changes (its codicon's `discard`), drawn as lucide's are: an L-shaped
 * head at its top left, its line round a half circle at its right and down to its foot (the user's call, Dec 20: "different
 * reset arrow symbol like what vscode uses to reset all changes"; lucide's RotateCcw till then).
 */
export const DiscardIcon = createLucideIcon("Discard", [
  ["path", { d: "M4.4 3.7v7.56h7.5", key: "head" }],
  ["path", { d: "M4.4 11.26 10.41 5.25a5.3 5.3 0 0 1 7.5 7.5L10.46 20.2", key: "line" }],
]);

/**
 * A plan's current step while its reply waits on the user's answer, and in a plan's line in its reply (PlanSteps): lucide's
 * CircleDot, its dot filled and twice as wide, 8 of its 24 across (the user's call, Dec 22: "the dot needs to be bigger"; lucide's
 * is 4).
 */
export const StepDotIcon = createLucideIcon("StepDot", [
  ["circle", { cx: "12", cy: "12", r: "10", key: "ring" }],
  ["circle", { cx: "12", cy: "12", r: "4", fill: "currentColor", stroke: "none", key: "dot" }],
]);

/**
 * A plan's step that's done: a solid disc, its check cut out of it in the page's color (`.step-done-check`), never a ring (the
 * user's call, Dec 22: "it shoud have solid checkmarks not hollow").
 */
export const StepDoneIcon = createLucideIcon("StepDone", [
  ["circle", { cx: "12", cy: "12", r: "11", fill: "currentColor", stroke: "none", key: "disc" }],
  ["path", { d: "m7.5 12.5 3 3 6-6.5", className: "step-done-check", key: "check" }],
]);

/**
 * A Session's (New ›'s): two speech bubbles, one over the other (the user's pick, Dec 20: "two bubbles is good we should use
 * that"; lucide's Play till then). Drawn as Claude's icons are.
 */
export const SessionIcon = createLucideIcon("Session", [
  ["path", { d: "M6 8.5h6a3.5 3.5 0 0 1 3.5 3.5v2a3.5 3.5 0 0 1-3.5 3.5H8.5l-3 2.5v-2.6A3.5 3.5 0 0 1 2.5 14v-2A3.5 3.5 0 0 1 6 8.5Z", key: "front" }],
  ["path", { d: "M9 8.5V7a3.5 3.5 0 0 1 3.5-3.5h5.5A3.5 3.5 0 0 1 21.5 7v2A3.5 3.5 0 0 1 18 12.5h-2.5", key: "back" }],
]);

const ACTIVITY: Record<Activity, string> = { running: "Running", asking: "Needs feedback", new: "New" };

/** A session's state, as a filter names it (BoardFilter.tsx): idle, none of the others. */
export type SessionState = Activity | "interrupted" | "idle";
const STATES: Record<SessionState, string> = { ...ACTIVITY, interrupted: "Interrupted", idle: "Idle" };
export const stateName = (state: SessionState): string => STATES[state];

/**
 * Where a state's icon goes (`className`, one grid cell: a row's, a tab's, a run's), showing `icon`, which `shows` names: an
 * Activity, "interrupted", or another. Changed, the new one's there at once and the old gone, nothing fading (the user's calls,
 * Dec 23: "the fadein and out effect of the status dot things is stupid it should immediately appear eg if i click mark as read,
 * blue dot should immeidately appear"; Dec 26, again over a fade). `children`: what's there whatever it shows (Repeats' arrows,
 * under its dot).
 */
export function IconIn({ shows, icon, children, ...props }: ComponentProps<"span"> & { shows: string; icon: ReactNode }) {
  return (
    <span {...props}>
      {children}
      {/* Drawn anew as what it shows changes (a running dot's breathing joins every dot's from its first frame: ActivityDot). */}
      <Fragment key={shows}>{icon}</Fragment>
    </span>
  );
}

/** Start at the document timeline's origin so later arrivals join the same cycle. */
export function syncIconAnimation(icon: Element, name: string) {
  for (const animation of icon.getAnimations()) {
    if (animation instanceof CSSAnimation && animation.animationName === name && animation.startTime !== 0) animation.startTime = 0;
  }
}

/** The at-work dot's animation (styles.css): its breathing, a 2s cycle. One renamed or added there goes here too, or the dots drift apart. */
const RUNNING = ["running-pulse"];

// The ref aligns the first paint. animationstart covers CSS restarting on the same dot (e.g. reduced motion turned off).
function syncBeacon(dot: HTMLSpanElement | null) {
  if (dot) for (const name of RUNNING) syncIconAnimation(dot, name);
}

/**
 * A row's or a tab's dot, Claude's size (8 across), only while there's something to see: its agents at work (a calm gray,
 * breathing, every dot in step), asking you (orange; it wins over at work), or done since you last looked (blue). Nothing once
 * you've seen it: its place blank, on the board, in the sidebar and on a tab (the user's calls, Dec 17, after a faint dot
 * there: "no longer put a dot if it should be blank"; Dec 24, on tabs: "never replace what should be "blank" with "darkish
 * dot""; Dec 26, again, a faint one tried once more that day), its room kept: a tab's is its ×'s (panels.css .tab-mark), so it never changes width as a reply begins
 * and ends.
 */
export function ActivityDot({ activity }: { activity: Activity | null }) {
  if (!activity) return null;
  return (
    <span
      ref={activity === "running" ? syncBeacon : undefined}
      onAnimationStart={(e) => syncBeacon(e.currentTarget)}
      className="activity-dot"
      data-activity={activity}
      role="img"
      aria-label={ACTIVITY[activity]}
    />
  );
}

export function InterruptedIcon({ label = "Interrupted" }: { label?: string }) {
  return <TriangleAlert size={14} className="interrupted-icon" role="img" aria-label={label} />;
}

/** A chat's state's icon (sessionState.ts), on its row and its tab alike, and what it shows (IconIn's `shows`): with none, nothing (""). */
export const markOf = (state: Activity | "interrupted" | null) => ({ shows: state ?? "", icon: state === "interrupted" ? <InterruptedIcon /> : <ActivityDot activity={state} /> });
