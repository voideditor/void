import clsx from "clsx";
import { Circle, CircleX, LoaderCircle, type LucideIcon } from "lucide-react";
import { StepDoneIcon, syncIconAnimation } from "./stateIcons";

const STEP_ICONS: Partial<Record<string, LucideIcon>> = { completed: StepDoneIcon, in_progress: LoaderCircle, cancelled: CircleX };

/** A step's turning ring on the page's clock, as every one is: drawn again elsewhere (its plan moved under its reply's end), it turns on, never starting over. */
const onClock = (icon: SVGSVGElement | null) => {
  if (icon) syncIconAnimation(icon, "spin");
};

/**
 * A plan's steps (docs/design.md, Tool activity): each its state's icon, all one gray, then its words. Its current step a ring
 * with a gap in it, the current plan's (`turns`: shown only while its turn runs, its reply working or waiting on the user's
 * answer) turning clockwise (the user's call, Dec 31: "this target symbol should be a solid line with a hole in it spinning like
 * we had before"); still for reduced motion, and in a plan's line in its reply, as its steps were then. One not started is a
 * plain, solid ring (the user's call, Dec 22: "make them ... solid rings"; dashed till then).
 */
export function PlanSteps({ todos, turns }: { todos: { content: string; status: string }[]; turns: boolean }) {
  return (
    <ul className="todo-list">
      {todos.map((todo, i) => {
        const turning = turns && todo.status === "in_progress";
        const Icon = STEP_ICONS[todo.status] ?? Circle;
        return (
          <li key={i} className={clsx("todo-step", todo.status)}>
            <Icon size={14} className={clsx(turning && "spin")} ref={turning ? onClock : undefined} onAnimationStart={turning ? (e) => onClock(e.currentTarget) : undefined} />
            <span>{todo.content}</span>
          </li>
        );
      })}
    </ul>
  );
}
