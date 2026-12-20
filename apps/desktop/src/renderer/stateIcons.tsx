import { Circle, CircleCheck, CircleDashed, CircleX, createLucideIcon, RotateCw, type LucideIcon } from "lucide-react";
import { boardGroupName, type BoardGroup } from "../shared/kanban";

/**
 * The board's states, each one icon, drawn the same wherever it's shown: on a row where its status goes and by its name in a
 * Status menu (docs/design.md, State icon): its groups' (Done, In progress, Repeats, Todo, Backlog, Canceled), and Bots'.
 * Lucide's at 14, Bots' our own, all one gray, --muted, but Done's green check (styles.css). In progress's a gray dot alone,
 * no ring (the user's call, Dec 19: "the icon for in progress should be a gray dot not with the circle around it");
 * Recurring's a cycle with a dot in it.
 */
export type BoardState = BoardGroup | "bots";

/** What a task's agents are doing, by its row's dot: at work (the void's static), asking you, or done since you last looked. */
export type Activity = "running" | "asking" | "new";

/**
 * Bots' robot, our own, drawn as Claude's icons are: one soft rounded head (radius 5 of its 17 across), a short antenna with
 * a dot on it, two upright eyes; round caps and joins, lucide's weight (2 on 24). Its head in its box's middle (12.5, as
 * words' lowercase letters are beside it; the antenna light above): drawn 1.5 lower till the user's call, Dec 20, "review
 * bot picker and icon dont seem v aligned properly". Made a lucide icon, so it's drawn as theirs are wherever a robot is (an
 * agent's chat linked, a subagent's step).
 */
export const BotIcon = createLucideIcon("Bot", [
  ["rect", { x: "3.5", y: "6.5", width: "17", height: "12", rx: "5", key: "head" }],
  ["path", { d: "M12 6.5V3.75", key: "antenna" }],
  ["circle", { cx: "12", cy: "2.25", r: "1.5", fill: "currentColor", stroke: "none", key: "tip" }],
  ["path", { d: "M9.25 11.75v1.5M14.75 11.75v1.5", key: "eyes" }],
]);

const ACTIVITY: Record<Activity, string> = { running: "Running", asking: "Needs feedback", new: "New" };

const ICONS: Record<Exclude<BoardState, "in_progress">, LucideIcon> = {
  done: CircleCheck,
  todo: Circle,
  backlog: CircleDashed,
  recurring: RotateCw,
  // Linear's: a ring with an x in it.
  canceled: CircleX,
  bots: BotIcon,
};
/** Those with a dot in them: Recurring's cycle. */
const DOTTED: ReadonlySet<BoardState> = new Set(["recurring"]);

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
  return (
    <span className="state-icon" data-state={state} role="img" aria-label={label}>
      <Icon size={14} />
      {activity ? <ActivityDot activity={activity} /> : DOTTED.has(state) && <span className="state-icon-dot" />}
    </span>
  );
}

/**
 * A row's dot, Claude's size (8 across), only while there's something to see: its agents at work (gray, the void's static),
 * asking you (orange; it wins over at work), or done since you last looked (blue). Nothing once you've seen it: its place
 * blank (the user's call, Dec 17, after a faint dot there: "no longer put a dot if it should be blank").
 */
export function ActivityDot({ activity, tab = false }: { activity: Activity | null; tab?: boolean }) {
  return activity && <span className={tab ? "activity-dot tab-icon" : "activity-dot"} data-activity={activity} role="img" aria-label={ACTIVITY[activity]} />;
}
