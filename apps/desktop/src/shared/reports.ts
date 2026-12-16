/**
 * A task's agent's report to its Swarm Manager (main/agent/branches.ts): its first line, "[agent report] Add the page
 * finished", names the agent and says how its turn ended.
 */
export const ENDED = { done: "finished", failed: "failed", waiting: "is waiting on the user", working: "is working" } as const;
/** A task's agent's message to its Swarm Manager as it works (message_manager): "[agent report] Add the page says". */
export const SAYS = "says";
const ENDINGS: readonly string[] = [...Object.values(ENDED), SAYS];

/** A report's first line (past its "[agent report]"): the agent's name, and how its turn ended (or that it says something). */
export function reportedAs(line: string): { name: string; ended: string } {
  const ended = ENDINGS.find((e) => line.endsWith(` ${e}`));
  return ended ? { name: line.slice(0, -ended.length - 1), ended } : { name: line, ended: "" };
}
