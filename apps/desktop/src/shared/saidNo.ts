/**
 * What a call ends with when the user said no to what it asked (docs/design.md, Asks), the agent told so in these words:
 * questions skipped, a secret not given, a call not allowed. The user's own answer, not a failure: its line in the chat is a
 * call's as any, not red (ToolCall).
 */
export const SAID_NO = {
  declined: "The user declined this.",
  skipped: "The user skipped these questions.",
  notGiven: (name: string) => `The user didn't give ${name}.`,
  commandNotAllowed: "The user didn't allow this command.",
  changesNotAllowed: "The user didn't allow these changes.",
};

/** Whether a call's error is the user's no: one of SAID_NO's, as it is or within an agent's own words. */
export const saidNo = (error: string) => /\bThe user (?:declined this|skipped these questions|didn't give \S+|didn't allow (?:this command|these changes))\./.test(error);
