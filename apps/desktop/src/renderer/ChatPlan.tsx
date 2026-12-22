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
 * Once a message follows the reply that wrote the plan (the user's, or one taken in as it went), the plan stays after the reply
 * before that message till the agent writes a new one (the user's call, Dec 22: "if the user sends a message, the plan should
 * not appear glued anymore, until the ai does anything with the plan again"): that reply's row; -1 while none has.
 */
function leftAt(shown: UIMessage[], planId: string): number {
  let at = -1;
  for (const [i, m] of shown.entries()) if (planOf(m)?.toolCallId === planId) at = i;
  const next = at < 0 ? -1 : shown.findIndex((m, i) => i > at && m.role === "user");
  return next < 0 ? -1 : next - 1;
}

/**
 * Where the plan goes among a chat's rows (`shown`, as MessageList lays them out). Working, it ends its reply, above the run on
 * the activity line (`inReply`, the last row's); else it's a row of its own (`card`): after the row `after` names, once a
 * message follows its reply (leftAt), else last.
 */
export function placePlan(shown: UIMessage[], plan: ShownPlan | null) {
  if (!plan) return { inReply: null, card: null, after: null };
  const left = leftAt(shown, plan.part.toolCallId);
  if (left < 0 && plan.state === "working" && shown.at(-1)?.role === "assistant") return { inReply: plan.part, card: null, after: null };
  return { inReply: null, card: <ChatPlan key="plan" part={plan.part} state={plan.state} />, after: shown[left]?.id ?? null };
}
