import { Circle, CircleCheck, CircleDashed, CircleX, createLucideIcon, TriangleAlert, type LucideIcon } from "lucide-react";
import { Fragment, useCallback, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { boardGroupName, type BoardGroup } from "../shared/kanban";
import { useShown } from "./kept";

/**
 * The board's states, each one icon, drawn the same wherever it's shown: on a row where its status goes and by its name in a
 * Status menu (docs/design.md, State icon): its groups' (Done, In progress, Repeats, Todo, Backlog, Canceled), and Bots'.
 * Lucide's at 14, Bots' our own, all one gray, --muted, but Done's green check (styles.css). In progress's a gray dot alone,
 * no ring (the user's call, Dec 19: "the icon for in progress should be a gray dot not with the circle around it");
 * Recurring's a cycle with a dot in it.
 */
export type BoardState = BoardGroup | "bots";

/** What a task's agents are doing, by its row's dot: at work (breathing), asking you, or done since you last looked. */
export type Activity = "running" | "asking" | "new";

/**
 * Bots' robot, our own, drawn as Claude's icons are: a squircle head (17 by 12.5, between a square and an oval, curved all
 * the way round: the user's pick, Dec 20, robot 20 of the icon gallery), a short antenna with a dot on it, two upright eyes;
 * round caps and joins, lucide's weight. Its head in its box's middle (12.5, as words' lowercase letters are beside it; the
 * antenna light above: the user's call, Dec 20, "review bot picker and icon dont seem v aligned properly"). Made a lucide
 * icon, so it's drawn as theirs are wherever a robot is (an agent's chat linked, a subagent's step).
 */
export const BotIcon = createLucideIcon("Bot", [
  ["path", { d: "M20.5 12.5C20.5 17.5 18.8 18.75 12 18.75C5.2 18.75 3.5 17.5 3.5 12.5C3.5 7.5 5.2 6.25 12 6.25C18.8 6.25 20.5 7.5 20.5 12.5Z", key: "head" }],
  ["path", { d: "M12 6.25V3.95", key: "antenna" }],
  // Its dot a bit bigger than lucide's 1.5 (the user's call, Dec 20: "the dot on the antenna ought to be bit bigger").
  ["circle", { cx: "12", cy: "2.1", r: "1.85", fill: "currentColor", stroke: "none", key: "tip" }],
  ["path", { d: "M9.25 11.75v1.5M14.75 11.75v1.5", key: "eyes" }],
]);

/**
 * A Session's (what the box makes, a chat that runs: Makes', New ›'s): two speech bubbles, one over the other (the user's
 * pick, Dec 20: "two bubbles is good we should use that"; lucide's Play till then). Drawn as Claude's icons are.
 */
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
 * Reset (an invite link's, a folder's): VS Code's Discard All Changes (its codicon's `discard`), drawn as lucide's are: an L-shaped
 * head at its top left, its line round a half circle at its right and down to its foot (the user's call, Dec 20: "different
 * reset arrow symbol like what vscode uses to reset all changes"; lucide's RotateCcw till then).
 */
export const DiscardIcon = createLucideIcon("Discard", [
  ["path", { d: "M4.4 3.7v7.56h7.5", key: "head" }],
  ["path", { d: "M4.4 11.26 10.41 5.25a5.3 5.3 0 0 1 7.5 7.5L10.46 20.2", key: "line" }],
]);

/**
 * A plan's current step while its reply waits on the user or has stopped: lucide's CircleDot, its dot filled and twice as wide,
 * 8 of its 24 across (the user's call, Dec 22: "the dot needs to be bigger"; lucide's is 4).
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

export const SessionIcon = createLucideIcon("Session", [
  ["path", { d: "M6 8.5h6a3.5 3.5 0 0 1 3.5 3.5v2a3.5 3.5 0 0 1-3.5 3.5H8.5l-3 2.5v-2.6A3.5 3.5 0 0 1 2.5 14v-2A3.5 3.5 0 0 1 6 8.5Z", key: "front" }],
  ["path", { d: "M9 8.5V7a3.5 3.5 0 0 1 3.5-3.5h5.5A3.5 3.5 0 0 1 21.5 7v2A3.5 3.5 0 0 1 18 12.5h-2.5", key: "back" }],
]);

const ACTIVITY: Record<Activity, string> = { running: "Running", asking: "Needs feedback", new: "New" };

const ICONS: Record<Exclude<BoardState, "in_progress">, LucideIcon> = {
  done: CircleCheck,
  todo: Circle,
  backlog: CircleDashed,
  recurring: RepeatsIcon,
  // Linear's: a ring with an x in it.
  canceled: CircleX,
  bots: BotIcon,
};

/**
 * A board state's icon: on a row where its status goes (a task's not in progress: its group's; a bot's, Bots'), as the
 * sidebar's rows have it, under its heading's arrow, and in a Status menu; never on a heading (the user's calls, Dec 17:
 * its arrow in the icon's place). A Todo or Backlog row's at work, asking or new to you: its dot over it (`activity`, in its
 * ring; RowState: the user's call, Dec 19, "todo/backlog should show the dot overlayed on the status symbol keep that").
 */
export function StateIcon({ state, activity = null }: { state: BoardState; activity?: Activity | null }) {
  const label = state === "bots" ? "Bots" : boardGroupName(state);
  if (state === "in_progress") {
    return (
      <span className="state-icon" data-state={state} role="img" aria-label={label}>
        <span className="state-icon-progress" />
      </span>
    );
  }
  const Icon = ICONS[state];
  // No dot of its own in Repeats' arrows (the user's call, Dec 20: "the repeats shouldnt have a dot in it"): a row's activity
  // dot alone, while it's for you (TaskRow's overOf), fading in and out over them.
  return (
    <IconIn className="state-icon" data-state={state} role="img" aria-label={label} shows={activity ?? ""} icon={activity && <ActivityDot activity={activity} />}>
      <Icon size={14} />
    </IconIn>
  );
}

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * Where a state's icon goes (`className`, one grid cell: a row's, a tab's, a run's), showing `icon`, which `shows` names: an
 * Activity or "interrupted" (the looks its ::before draws, styles.css), or another. Changed while it's seen, the new fades
 * in over the old in --name-fade, as a name does (NameIn), the old drawn alone, as its ::before (`data-icon-was`,
 * as a line's old words are: WordsIn), so a check or a screen reader reads only what it shows now; both faded, it's let go,
 * and it's just its place again: a row moved in the list is put in anew, and its @starting-style would fade it over again.
 * `children`: what's there whatever it shows (Repeats' arrows, under its dot). Out of sight, or with reduced motion, at once.
 * (Andrew's calls, Dec 22: "dont abruptly appear/disappear, but transition cleanly"; Dec 25, over Mathew's, at once from Dec 23.)
 * It's an attribute, never a class: checks compare a row's first cell's class whole (e2e/sidebar.js, ai.js).
 */
export function IconIn({ ref, shows, icon, children, ...props }: ComponentProps<"span"> & { shows: string; icon: ReactNode }) {
  const fades = useShown() && !reducedMotion.matches;
  const [state, setState] = useState<{ shows: string; was: string | null }>({ shows, was: null });
  // Fading out, what it showed; or, if that was nothing, what still was (a dot gone a moment as the next comes).
  if (state.shows !== shows) setState({ shows, was: fades ? state.shows || (state.was ?? "") : null });
  else if (!fades && state.was !== null) setState({ shows, was: null });
  const slot = useRef<HTMLSpanElement | null>(null);
  // Its own, and the one it's given (a tooltip's, on a run's: Tip).
  const refs = useCallback((el: HTMLSpanElement | null) => {
    slot.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) ref.current = el;
  }, [ref]);
  useLayoutEffect(() => {
    const el = slot.current;
    if (!el || state.was === null) return;
    const all = el.getAnimations({ subtree: true });
    // The old one's own (the running dot's flow and glow) in step with every dot's from its first frame (syncIconAnimation).
    for (const a of all) if (a instanceof CSSAnimation && a.effect instanceof KeyframeEffect && a.effect.pseudoElement === "::before") a.startTime = 0;
    // Once the old's faded out and the new in (or either's cut short: the view gone, less motion asked for).
    let mounted = true;
    const fading = all.filter((a) => a instanceof CSSTransition && a.transitionProperty === "opacity").map((a) => a.finished);
    void Promise.allSettled(fading).then(() => mounted && setState((s) => ({ ...s, was: null })));
    return () => {
      mounted = false;
    };
  }, [state]);
  return (
    <span {...props} ref={refs} data-icon-was={state.was ?? undefined}>
      {children}
      {/* Drawn anew as what it shows changes, so it fades in (@starting-style). */}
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
 * A row's or a tab's dot, Claude's size (8 across): its agents at work (a calm gray, breathing, every dot in step), asking you
 * (orange; it wins over at work), or done since you last looked (blue). Idle, none of those, the at-work dot's quiet twin in its
 * place (still, and fainter than that one ever gets: styles.css .status-none), never a blank, on a tab, a sidebar row and a
 * board row alike (Andrew's calls, Dec 22: "on tabs, left sidebar, and board - no blank status"; Dec 25: "status icons dont
 * disappear when done but always have the idle color like what we had before"; blank for a day between, Mathew's call).
 */
export function ActivityDot({ activity }: { activity: Activity | null }) {
  if (!activity) return <span className="status-none" aria-hidden />;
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

export function InterruptedIcon() {
  return <TriangleAlert size={14} className="interrupted-icon" role="img" aria-label="Interrupted" />;
}

/**
 * A chat's state's icon (sessionState.ts), on its row and its tab alike, and what it shows (IconIn's `shows`): with none, its
 * dot's quiet twin, which shows nothing (""): too faint to fade out, it only makes way for the next, which fades in, so one
 * coming and going within a fade still fades out from full.
 */
export const markOf = (state: Activity | "interrupted" | null) => ({ shows: state ?? "", icon: state === "interrupted" ? <InterruptedIcon /> : <ActivityDot activity={state} /> });
