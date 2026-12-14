import { replyingThreads, specSent, type ReplyOutcome } from "../ai";
import * as data from "../data";
import { emit } from "../ipc";
import { userMessage } from "../messages";
import type { SubagentEnded } from "../tasks";

/**
 * An agent's report to the chat that set it working (docs/design.md, A task; A chat's messages): a branch's agent's to its
 * Swarm Manager, each turn of its that the manager began (agent/branches.ts), and a background agent's (a subagent in the
 * background) to its chat, as it ends (subagentEnded). A message in that chat from the app, not the user, "[agent report]
 * Add the page finished", then what it did, which starts the chat's turn. One that comes while the chat's replying waits for
 * that reply to end (reportsHeld), and goes then unless the chat's been shown what it says since (list_branches,
 * wait_for_branches; task_output); that reply stopped, it waits for the chat's next turn.
 */

/** A chat's: the reports that came as it replied, each what it's of (a branch's worktree, a subagent's task) and when that ended. */
const held = new Map<string, { of: string; at: number; text: string }[]>();
/** What a report's of: when its chat was last shown it ended. */
const seen = new Map<string, number>();
/** A chat's: when the user last stopped its reply. */
const stopped = new Map<string, number>();

/** The chat's been shown that what a report's of ended (list_branches, task_output): a report of it held for it isn't sent. */
export function shown(of: string): void {
  seen.set(of, Date.now());
}

/** A report as the chat's next message; `wake`, and has it replied to (else it waits for the chat's next turn). */
async function post(chat: string, text: string, wake: boolean): Promise<void> {
  const thread = await data.store.thread(chat);
  if (!thread || thread.archivedAt) return;
  const sent = await data.store
    .update(chat, (saved) => {
      const now = Date.now();
      const message = userMessage(text, [], now, saved.messages);
      saved.messages.push(message);
      saved.updatedAt = now;
      return message;
    })
    .catch(() => null);
  if (!sent) return;
  emit("state:changed");
  if (wake) specSent(chat, sent);
}

/** A report (`text`) to `chat` of what ended `at` (`of`): it starts the chat's turn, or, while it's replying, waits for that reply's end. */
export async function report(chat: string, of: string, at: number, text: string): Promise<void> {
  // Not replying: it starts its turn, unless the user stopped the one it was in since (as a report held for it would wait).
  if (!replyingThreads().includes(chat)) return post(chat, text, (stopped.get(chat) ?? 0) < at);
  held.set(chat, [...(held.get(chat) ?? []).filter((r) => r.of !== of), { of, at, text }]);
}

/** A chat's reply ended: the reports held as it replied, of what it hasn't been shown since; stopped, they wait for its next turn. */
export async function reportsHeld(chat: string, outcome: ReplyOutcome): Promise<void> {
  if (outcome === "stopped") stopped.set(chat, Date.now());
  const reports = held.get(chat) ?? [];
  held.delete(chat);
  for (const r of reports) if ((seen.get(r.of) ?? 0) < r.at) await post(chat, r.text, outcome !== "stopped");
}

/**
 * A background agent (a subagent in the background, agent/index.ts) ended, not stopped: its report to the chat that started it,
 * "[agent report] Background agent Read the docs finished", then its task and its own report quoted.
 */
export function subagentEnded(chat: string, ended: SubagentEnded): void {
  const line = ["Background agent", ended.subagent.replace(/\s+/g, " ").trim(), ended.failed ? "failed" : "finished"].filter(Boolean).join(" ");
  const text = [`[agent report] ${line}`, "", `- Background task: ${ended.id}`, ...(ended.report.trim() ? ["", "Its report:", "", ended.report.trim().replace(/^/gm, "> ")] : [])].join("\n");
  void report(chat, ended.id, Date.now(), text).catch((err: unknown) => console.error("A background agent's report failed:", err));
}
