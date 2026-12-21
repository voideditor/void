import type { UIMessage } from "ai";
import type { Message } from "../../shared/types";

/** A message's parts as the agent's sent them, `note` (what the app tells it with them) before its words. */
export const withNote = (note: string | undefined, parts: UIMessage["parts"]): UIMessage["parts"] => (note ? [{ type: "text", text: note }, ...parts] : parts);

/**
 * What the agent's told of a turn's edits undone (Undo, under its reply: turnEdits.ts), with the first message it gets after:
 * the files put back. By that message's ID.
 */
export function undoNotes(messages: Message[]): Map<string, string> {
  const notes = new Map<string, string[]>();
  for (const message of messages) {
    const edits = message.edits;
    if (!edits?.undoneAt) continue;
    const at = edits.undoneAt;
    const next = messages.find((m) => m.role === "user" && m.createdAt >= at);
    if (!next) continue;
    const named = edits.files.slice(0, 20).map((f) => f.path).join(", ") + (edits.count > 20 ? `, and ${edits.count - 20} more` : "");
    const said = `The user undid the edits of one of your earlier turns: ${named} ${edits.count === 1 ? "is" : "are"} back as before it. Read them again before you rely on those edits.`;
    notes.set(next.id, [...(notes.get(next.id) ?? []), said]);
  }
  return new Map([...notes].map(([id, said]) => [id, `<system-reminder>\n${said.join("\n")}\n</system-reminder>`]));
}
