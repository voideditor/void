import type { MoveBrief, MovePlan } from "../shared/moves";
import type { Confirmation } from "./ConfirmDialog";

/**
 * A move's question, asked as it's dropped (docs/design.md, Moving sessions; the user's calls, Dec 22: "it should show a modal
 * showing what they are about to do", then "the modal you show is insane"): its title, and one sentence of what it does;
 * Cancel, or Move.
 */

type Named = Pick<MoveBrief, "title">;
const q = (chat: Named) => `“${chat.title}”`;

/** What moving `chat` under `into` does, by name, with the `n` agents nested under it (the user's words, Dec 23); the AI's card's too. */
export function movedUnder(chat: Named, n: number, into: Named): string {
  if (n === 0) return `We'll move ${q(chat)} under ${q(into)}.`;
  return `We'll make ${q(chat)} and ${n === 1 ? "its child" : "its children all"} nested under ${q(into)}.`;
}

/** A chat moved under another (planMove's `move`), or out from under its own, a session of its own (`apart`), its children with it; or two switched (`switch`), the others under the first under the second too. */
export function moveQuestion({ kind, chat, from, into, children }: MovePlan): Confirmation {
  const n = children.length;
  if (into && kind === "switch") {
    const others = n ? ` and its other ${n === 1 ? "child" : "children"}` : "";
    return { title: `Switch ${q(chat)} and ${q(into)}?`, description: `We'll put ${q(into)} on top, with ${q(chat)}${others} nested under it.`, action: "Switch" };
  }
  if (into) return { title: `Move ${q(chat)} under ${q(into)}?`, description: movedUnder(chat, n, into), action: "Move" };
  return { title: `Move ${q(chat)} out of ${q(from ?? chat)}?`, description: `We'll make ${q(chat)} its own session${n ? `, with ${n === 1 ? "its child" : "its children"} nested under it` : ""}.`, action: "Move" };
}

/** A tab's ×, asked (the user's words, Dec 23): its chat archived; one with agents under it (`under`), which leads next, its button a menu of them. */
export function closeQuestion(chat: Named, under: readonly Pick<MoveBrief, "id" | "title">[]): Confirmation {
  const title = `Archive ${q(chat)}?`;
  if (under.length === 0) return { title, description: "This will archive the session.", action: "Archive" };
  const description = "This will archive this session. Which subsession should become the new leader?";
  return { title, description, action: "Choose", choices: under.map((t) => ({ value: t.id, label: t.title })) };
}
