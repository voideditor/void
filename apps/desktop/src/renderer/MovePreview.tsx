import type { MoveBrief, MovePlan } from "../shared/moves";
import type { Confirmation } from "./ConfirmDialog";

/**
 * A move's question, asked as it's dropped (docs/design.md, Moving sessions; the user's calls, Dec 22: "it should show a modal
 * showing what they are about to do", then "the modal you show is insane"): its title, and one sentence of what it does;
 * Cancel, or Move.
 */

const q = (chat: Pick<MoveBrief, "title">) => `“${chat.title}”`;
/** "its child", "its 3 children": the tabs a tab started, which go with it. */
const childrenOf = (n: number) => (n === 1 ? "its child" : `its ${n} children`);

/** A session moved under another (planJoin's): its chats that one's tabs. */
function joinQuestion({ from, into, moving }: Extract<MovePlan, { kind: "join" }>): Confirmation {
  const description = moving.length > 1 ? `We'll move the session and its children to all be nested under ${q(into)}.` : `We'll move this session under ${q(into)}.`;
  return { title: `Move ${q(from)} under ${q(into)}?`, description, action: "Move" };
}

/** A tab moved to another session (planMove's `move`), or out of its own, a session of its own (`apart`), its children with it. */
function tabQuestion({ chat, from, into, children }: Extract<MovePlan, { kind: "apart" | "move" }>): Confirmation {
  const n = children.length;
  if (!into) {
    return { title: `Move ${q(chat)} out of ${q(from)}?`, description: n ? `We'll make this its own session, with ${childrenOf(n)} nested under it.` : "We'll make this its own session.", action: "Move" };
  }
  const description = n ? `We'll move this session and ${childrenOf(n)} to all be nested under ${q(into)}.` : `We'll move this session under ${q(into)}.`;
  return { title: `Move ${q(chat)} to ${q(into)}?`, description, action: "Move" };
}

export const moveQuestion = (plan: MovePlan): Confirmation => (plan.kind === "join" ? joinQuestion(plan) : tabQuestion(plan));
