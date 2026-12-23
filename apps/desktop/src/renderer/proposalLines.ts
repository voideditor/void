import { Merge, type LucideIcon } from "lucide-react";
import { SessionIcon } from "./stateIcons";

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** How the user answered it: done (started, merged), skipped, never shown (they'd written meanwhile); else it's still asked. */
type Outcome = "done" | "skipped" | "unshown" | "asked";

function outcomeOf(result: Record<string, unknown>): Outcome {
  if (result.started || result.merged) return "done";
  if (result.skipped) return "skipped";
  return result.shown === false ? "unshown" : "asked";
}

const SESSION: Record<Outcome, (title: string) => string> = {
  done: (title) => `Started ${title}`,
  skipped: (title) => `Skipped ${title}`,
  unshown: (title) => `Proposed ${title}`,
  asked: (title) => `Start ${title}?`,
};

const MERGE: Record<Outcome, (title: string) => string> = {
  done: (title) => `Merged ${title} into this session`,
  skipped: (title) => `Skipped merging ${title}`,
  unshown: (title) => `Proposed merging ${title}`,
  asked: (title) => `Merge ${title} into this session?`,
};

/** The tools that propose sessions: a new one (propose_session), another merged into the chat's own (propose_session_merge). */
type Proposal = "propose_session" | "propose_session_merge";
export const isProposal = (name: string): name is Proposal => name === "propose_session" || name === "propose_session_merge";

/**
 * A proposal's line in its reply (ToolCall; docs/design.md, Asks), said as the user answered it: a new session's, by its name
 * (Started “Fix the login test”); another merged into this one, by the other's (Merged “Fix login” into this session), which
 * only its card names while it's asked.
 */
export function proposalLine(name: Proposal, input: Record<string, unknown>, result: Record<string, unknown>): [LucideIcon, string] {
  const outcome = outcomeOf(result);
  if (name === "propose_session") return [SessionIcon, SESSION[outcome](`“${text(input.title)}”`)];
  const session = text(result.session);
  return [Merge, session ? MERGE[outcome](`“${session}”`) : "Merge another session into this one?"];
}
