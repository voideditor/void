import { isToolUIPart, type UIMessage } from "ai";
import { isTodo, planDone, showsToolCall, TodoList, type Part, type PlanState } from "./ToolCall";

/** The current plan (latestPlan), and its active step's state: working, waiting on the user, or paused (its reply's over). */
export interface ShownPlan {
  part: Part;
  state: PlanState;
}

export function planState(working: boolean, going: boolean): PlanState {
  if (working) return "working";
  return going ? "waiting" : "paused";
}

const plans = new WeakMap<UIMessage, Part | null>();
/** Read once a message: a chat's messages stay the same objects as it grows. */
export function planOf(m: UIMessage): Part | null {
  if (m.role !== "assistant") return null;
  const cached = plans.get(m);
  if (cached !== undefined) return cached;
  let plan: Part | null = null;
  for (const part of m.parts) if (isToolUIPart(part) && isTodo(part) && showsToolCall(part)) plan = part;
  plans.set(m, plan);
  return plan;
}

/** The latest successful checklist stays across turns. Finishing it clears the plan, never revives an older one. */
export function latestPlan(messages: UIMessage[]): Part | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    const plan = m && planOf(m);
    if (plan) return planDone(plan) ? null : plan;
  }
  return null;
}

export function ChatPlan({ part, state = "paused" }: { part: Part | null; state?: PlanState }) {
  return part && <div className="chat-plan"><TodoList part={part} open state={state} /></div>;
}

/**
 * Where the plan goes among a chat's rows (`shown`, as MessageList lays them out): always at the chat's end, under all that's
 * been said, a message the user sent after it too, and the activity line under it (the user's call, Dec 22: "plan should stay
 * at bottom ... Plan / Then thinking"; it had stayed above a message sent after the reply that wrote it). Working, it ends its
 * reply, above the run on the activity line (`inReply`, the last row's); else it's a row of its own (`card`), the last.
 */
export function placePlan(shown: UIMessage[], plan: ShownPlan | null) {
  if (!plan) return { inReply: null, card: null };
  if (plan.state === "working" && shown.at(-1)?.role === "assistant") return { inReply: plan.part, card: null };
  return { inReply: null, card: <ChatPlan key="plan" part={plan.part} state={plan.state} /> };
}
