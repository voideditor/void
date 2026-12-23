import { isToolUIPart, type UIMessage } from "ai";
import { fieldsOf } from "../shared/messages";
import { isTodo, lastStepDone, PlanBox, showsToolCall, type Part, type PlanState } from "./ToolCall";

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

/** A message a person sent (the user, or a teammate): not the app's words, an agent's report or another chat's. A turn begins. */
function aTurnBegins(m: UIMessage): boolean {
  if (m.role !== "user") return false;
  const { app, fromAgent, viaChat } = fieldsOf(m.metadata);
  return !app && !fromAgent && !viaChat;
}

/**
 * The turn's checklist (the user's call, Dec 23): the latest its replies wrote since the last message a
 * person sent, done or not; none if they haven't written one, an earlier turn's left behind (its agent still has it, its own
 * calls: cli-agents/reply.ts agentPrompt quotes it when a conversation starts afresh).
 */
export function latestPlan(messages: UIMessage[]): Part | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!m || aTurnBegins(m)) return null;
    const plan = planOf(m);
    if (plan) return plan;
  }
  return null;
}

/**
 * Checked off as its turn ends (`ended`: over, not stopped): every step done but the last, still going,
 * that one's done too. Stopped, it's left as it was.
 */
export const checkedOff = (plan: Part | null, ended: boolean): Part | null => (plan && ended ? lastStepDone(plan) : plan);

export function ChatPlan({ part, state = "paused" }: { part: Part | null; state?: PlanState }) {
  return part && <div className="chat-plan"><PlanBox part={part} state={state} /></div>;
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
