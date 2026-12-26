/**
 * An agent's report to its parent (main/agent/agents.ts): its first line, "[agent report] Add the page finished", names the
 * agent and says how its turn ended.
 */
export const ENDED = { done: "finished", failed: "failed", waiting: "is waiting on the user", working: "is working" } as const;
/** Display only the answer and previews, never the routing or Git metadata. Older reports quoted the answer. */
export function reportBody(body: string): string {
  const header = /^(?:\[agent report\] Background agent [^\n]+\n\n)?- (?:Chat: [^\n]+|Id: \S+)(?:\n- Previews: (.+))?(?:\n- Branch: .+)?(?:\n\n|$)/.exec(body);
  if (!header) return body;
  const previews = header[1];
  const rest = body.slice(header[0].length);
  const old = /(?:^|\n\n)Its (?:final )?message:\n\n(> [\s\S]*)$/.exec(rest);
  const answer = old?.[1]?.replace(/^> ?/gm, "") ?? rest;
  return previews && !answer.includes(previews) ? `${previews}\n\n${answer}`.trim() : answer;
}

/** Legacy messages: "[agent report] Add the page says". */
export const SAYS = "says";
/** How an agent its parent set working ended other than by itself (a line, which wakes nothing): "[agent report] Add the page was stopped by the user". */
export const CUT = { user: "was stopped by the user", archived: "was archived", deleted: "was deleted", quit: "was cut off as the app quit" } as const;
/** A chat that came under another, or left it, in that one (main/sessionMoves.ts; a line): "[agent report] Fix the login page joined". */
export const MOVED = { joined: "joined", left: "left" } as const;
/** How a line in the chat that moved itself starts (main/sessionMoves.ts), no agent's name before it: "[agent report] This chat joined “Fix totals”". */
export const THIS_CHAT = "This chat ";
const ENDINGS: readonly string[] = [...Object.values(ENDED), SAYS, ...Object.values(CUT), ...Object.values(MOVED)];

/** A report's first line (past its "[agent report]"): the agent's name, and how its turn ended (or that it says something). */
export function reportedAs(line: string): { name: string; ended: string } {
  const ended = ENDINGS.find((e) => line.endsWith(` ${e}`));
  return ended ? { name: line.slice(0, -ended.length - 1), ended } : { name: line, ended: "" };
}

/** Whether a report's first line is a move's: a chat's that came under this one or left it, or this chat's own. */
export const isMove = (line: string): boolean => line.startsWith(THIS_CHAT) || [MOVED.joined, MOVED.left].some((did) => line.endsWith(` ${did}`));
