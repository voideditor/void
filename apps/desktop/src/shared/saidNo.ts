/**
 * What a call ends with when the user said no to what it asked (docs/design.md, Asks), the agent told so in these words:
 * questions skipped, a secret not given, a call not allowed. The user's own answer, not a failure: its line in the chat is a
 * call's as any, not red, and says only Skipped or Denied (ToolCall).
 */
export const SAID_NO = {
  declined: "The user declined this.",
  skipped: "The user skipped these questions.",
  notGiven: (name: string) => `The user didn't give ${name}.`,
  commandNotAllowed: "The user didn't allow this command.",
  changesNotAllowed: "The user didn't allow these changes.",
};

/**
 * A call's error, if it's the user's no (one of SAID_NO's, as it is or within an agent's own words), as the chat says it: what
 * they skipped (questions, a secret), Skipped; what they didn't allow, Denied. Else null.
 */
export function saidNo(error: string): "Skipped" | "Denied" | null {
  if (/\bThe user (?:skipped these questions|didn't give \S+)\./.test(error)) return "Skipped";
  return /\bThe user (?:declined this|didn't allow (?:this command|these changes))\./.test(error) ? "Denied" : null;
}
