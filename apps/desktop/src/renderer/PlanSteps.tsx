import clsx from "clsx";
import { Circle, CircleX, LoaderCircle, type LucideIcon } from "lucide-react";
import { StepDoneIcon, StepDotIcon, syncIconAnimation } from "./stateIcons";
import { Tip } from "./Tip";

/** How the chat's current plan's turn runs, as it's shown only while it does (ChatPlan placePlan): its reply working, or waiting on the user's answer. */
export type PlanState = "working" | "waiting";

/** A step's icon, and what its tooltip says it is, by its state; one not started is to do. */
const STEPS: Partial<Record<string, [LucideIcon, string]>> = { completed: [StepDoneIcon, "Done"], cancelled: [CircleX, "Cancelled"] };
const TO_DO: [LucideIcon, string] = [Circle, "To do"];

/**
 * The current step's (`state`: the live plan's turn, or null in a plan's line in its reply): a ring with a gap in it while its
 * reply works; a circled dot while it waits on the user's answer, and in a reply's line, as its steps were then.
 */
const currentStep = (state: PlanState | null): [LucideIcon, string] => {
  if (state === "working") return [LoaderCircle, "In progress"];
  return [StepDotIcon, state === "waiting" ? "Waiting" : "In progress"];
};

/** A step's turning ring on the page's clock, as every one is: drawn again elsewhere (its plan moved under its reply's end), it turns on, never starting over. */
const onClock = (icon: SVGSVGElement | null) => {
  if (icon) syncIconAnimation(icon, "spin");
};

/**
 * A plan's steps (docs/design.md, Tool activity): each its state's icon, all one gray, then its words; the icon's tooltip says
 * what it is in a word or two (the user's calls, Dec 31: "keep it if it has meaning — but add tooltips too", "the plan states
 * (check blank, spinning, circlewithdot etc all need a 1-2 word tooltip)"). Its current step, while the live
 * plan's reply works (`state`), a ring with a gap in it turning clockwise (Dec 31: "a solid line with a hole in it spinning like
 * we had before"), still for reduced motion; while the reply waits on the user's answer, and in a plan's line in its reply
 * (`state` null), a circled dot. One not started is a plain, solid ring (Dec 22: "make them ... solid rings"; dashed till then).
 */
export function PlanSteps({ todos, state }: { todos: { content: string; status: string }[]; state: PlanState | null }) {
  return (
    <ul className="todo-list">
      {todos.map((todo, i) => {
        const current = todo.status === "in_progress";
        const turning = current && state === "working";
        const [Icon, is] = current ? currentStep(state) : (STEPS[todo.status] ?? TO_DO);
        return (
          <li key={i} className={clsx("todo-step", todo.status)}>
            <Tip label={is}>
              <Icon size={14} role="img" aria-label={is} className={clsx(turning && "spin")} ref={turning ? onClock : undefined} onAnimationStart={turning ? (e) => onClock(e.currentTarget) : undefined} />
            </Tip>
            <span>{todo.content}</span>
          </li>
        );
      })}
    </ul>
  );
}
