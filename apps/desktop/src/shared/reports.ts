/**
 * A branch's agent's report to its Swarm Manager (main/agent/branches.ts): its first line, "[agent report] Add the page
 * finished", names the agent and says how its turn ended.
 */
export const ENDED = { done: "finished", failed: "failed", waiting: "is waiting on the user", working: "is working" } as const;
const ENDINGS: readonly string[] = Object.values(ENDED);

/** A report's first line (past its "[agent report]"): the agent's name, and how its turn ended. */
export function reportedAs(line: string): { name: string; ended: string } {
  const ended = ENDINGS.find((e) => line.endsWith(` ${e}`));
  return ended ? { name: line.slice(0, -ended.length - 1), ended } : { name: line, ended: "" };
}
