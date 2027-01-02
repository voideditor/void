/**
 * What a call ends with when the user said no to what it asked (docs/design.md, Asks), the agent told so in these words:
 * questions skipped, a secret not given, a call not allowed. A skipped question completes silently. Other refusals keep
 * their line in the chat and open to Skipped or Denied (ToolCall). A call going as its reply was stopped (main/replies.ts)
 * ends saying who stopped it: the user, or (in a child's chat) the agent that started it, or that the app quit; it opens to
 * Stopped.
 */
export const SAID_NO = {
  declined: "The user declined this.",
  skipped: "The user skipped these questions.",
  notGiven: (name: string) => `The user didn't give ${name}.`,
  commandNotAllowed: "The user didn't allow this command.",
  changesNotAllowed: "The user didn't allow these changes.",
  stopped: "The user stopped this.",
  stoppedByParent: "The agent that started you stopped this.",
  quit: "Void quit as this was going.",
};

/**
 * A call's error, if it's the user's no (one of SAID_NO's, as it is or within an agent's own words), as the chat says it: what
 * they skipped (questions, a secret), Skipped; what they didn't allow, Denied; what was stopped as it went, Stopped. Else null.
 */
export function saidNo(error: string): "Skipped" | "Denied" | "Stopped" | null {
  if (/\bThe user (?:skipped these questions|didn't give \S+)\./.test(error)) return "Skipped";
  if (/\bThe (?:user|agent that started you) stopped this\.|\bVoid quit as this was going\./.test(error)) return "Stopped";
  return /\bThe user (?:declined this|didn't allow (?:this command|these changes))\./.test(error) ? "Denied" : null;
}
