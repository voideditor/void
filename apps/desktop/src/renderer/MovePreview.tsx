import type { MoveBrief, MovePlan } from "../shared/moves";
import type { Confirmation } from "./ConfirmDialog";

/**
 * A move's question, asked as it's dropped (docs/design.md, Moving sessions; the user's calls, Dec 22: "it should show a modal
 * showing what they are about to do", then "the modal you show is insane"): its title, and one sentence of what it does;
 * Cancel, or Move.
 */

type Named = Pick<MoveBrief, "title">;
const q = (chat: Named) => `“${chat.title}”`;

/** What moving `chat` under `into` does, by name, with the `n` tabs nested under it (the user's words, Dec 23); the AI's card's too. */
export function movedUnder(chat: Named, n: number, into: Named): string {
  if (n === 0) return `We'll move ${q(chat)} under ${q(into)}.`;
  return `We'll make ${q(chat)} and ${n === 1 ? "its child" : "its children all"} nested under ${q(into)}.`;
}

/** A session moved under another (planJoin's): its chats that one's tabs. */
function joinQuestion({ from, into, moving }: Extract<MovePlan, { kind: "join" }>): Confirmation {
  return { title: `Move ${q(from)} under ${q(into)}?`, description: movedUnder(from, moving.length - 1, into), action: "Move" };
}

/** A tab moved to another session (planMove's `move`), or out of its own, a session of its own (`apart`), its children with it. */
function tabQuestion({ chat, from, into, children }: Extract<MovePlan, { kind: "apart" | "move" }>): Confirmation {
  const n = children.length;
  if (!into) {
    return { title: `Move ${q(chat)} out of ${q(from)}?`, description: `We'll make ${q(chat)} its own session${n ? `, with ${n === 1 ? "its child" : "its children"} nested under it` : ""}.`, action: "Move" };
  }
  return { title: `Move ${q(chat)} to ${q(into)}?`, description: movedUnder(chat, n, into), action: "Move" };
}

export const moveQuestion = (plan: MovePlan): Confirmation => (plan.kind === "join" ? joinQuestion(plan) : tabQuestion(plan));

/** A tab's ×, asked (the user's words, Dec 23): its session archived; one with subsessions (`under`), which leads next, its button a menu of them. */
export function closeQuestion(chat: Named, under: readonly Pick<MoveBrief, "id" | "title">[]): Confirmation {
  const title = `Archive ${q(chat)}?`;
  if (under.length === 0) return { title, description: "This will archive the session.", action: "Archive" };
  const description = "This will archive this session. Which subsession should become the new leader?";
  return { title, description, action: "Choose", choices: under.map((t) => ({ value: t.id, label: t.title })) };
}
