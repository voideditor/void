/**
 * An agent's report to its parent (main/agent/agents.ts): its first line, "[agent report] Add the page finished", names the
 * agent and says how its turn ended.
 */
export const ENDED = { done: "finished", failed: "failed", waiting: "is waiting on the user", working: "is working" } as const;
/** An agent's message to its parent as it works (message_parent): "[agent report] Add the page says". */
export const SAYS = "says";
/** How an agent its parent set working ended other than by itself (a line, which wakes nothing): "[agent report] Add the page was stopped by the user". */
export const CUT = { user: "was stopped by the user", archived: "was archived", deleted: "was deleted", quit: "was cut off as the app quit" } as const;
const ENDINGS: readonly string[] = [...Object.values(ENDED), SAYS, ...Object.values(CUT)];

/** A report's first line (past its "[agent report]"): the agent's name, and how its turn ended (or that it says something). */
export function reportedAs(line: string): { name: string; ended: string } {
  const ended = ENDINGS.find((e) => line.endsWith(` ${e}`));
  return ended ? { name: line.slice(0, -ended.length - 1), ended } : { name: line, ended: "" };
}
