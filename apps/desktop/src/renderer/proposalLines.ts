import { Merge, type LucideIcon } from "lucide-react";
import { SessionIcon } from "./stateIcons";

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** How the user answered it: done (started, moved), skipped, never shown (they'd written meanwhile); else it's still asked. */
type Outcome = "done" | "skipped" | "unshown" | "asked";

function outcomeOf(result: Record<string, unknown>): Outcome {
  if (result.started || result.moved) return "done";
  if (result.skipped) return "skipped";
  return result.shown === false ? "unshown" : "asked";
}

/** A new one under this one (the user's words, Dec 23). */
const SESSION: Record<Outcome, (title: string) => string> = {
  done: (title) => `Started ${title}`,
  skipped: (title) => `Skipped ${title}`,
  unshown: (title) => `Proposed ${title}`,
  asked: (title) => `Start ${title} under this session?`,
};

/** Another session moved under this one (the user's words, Dec 23). */
const MOVE: Record<Outcome, (title: string) => string> = {
  done: (title) => `Moved ${title} under this session`,
  skipped: (title) => `Skipped moving ${title}`,
  unshown: (title) => `Proposed moving ${title} under this session`,
  asked: (title) => `Move ${title} under this session?`,
};

/** The tools that propose sessions: a new one (propose_session), another moved under the chat's own (propose_session_move). */
type Proposal = "propose_session" | "propose_session_move";
export const isProposal = (name: string): name is Proposal => name === "propose_session" || name === "propose_session_move";

/**
 * A proposal's line in its reply (ToolCall; docs/design.md, Asks), said as the user answered it: a new session's, by its name
 * (Started “Fix the login test”); another moved under this one, by the other's (Moved “Fix login” under this session), which
 * only its card names while it's asked.
 */
export function proposalLine(name: Proposal, input: Record<string, unknown>, result: Record<string, unknown>): [LucideIcon, string] {
  const outcome = outcomeOf(result);
  if (name === "propose_session") return [SessionIcon, SESSION[outcome](`“${text(input.title)}”`)];
  const session = text(result.session);
  return [Merge, session ? MOVE[outcome](`“${session}”`) : "Move another session under this one?"];
}
