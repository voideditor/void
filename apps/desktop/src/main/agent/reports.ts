import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import type { Message, Thread } from "../../shared/types";
import { replyingThreads, replyTo, type ReplyOutcome } from "../ai";
import * as data from "../data";
import { emit } from "../ipc";
import { appMessage } from "../messages";
import { going, goingOnSoon } from "../replies";
import { keptBy } from "../requests";
import type { CommandEnded } from "../tasks";
import type { CommandRan } from "../terminal";

/**
 * What comes to a chat from the agents and commands it set working (docs/design.md, Agents; A chat's messages): its children's
 * reports (agent/agents.ts), held till none of the turns it began goes on and then sent together, and its children's lines,
 * which wake nothing; a background command's report as it ends (commandEnded). A message in that chat from the app, not the
 * user, "[agent report] Add the page finished", then what it did, which starts the chat's turn (several at once, one turn for
 * them all). One that comes while the chat's replying waits for that reply to end (reportsHeld), and goes then unless the
 * chat's been shown what it says since (check_background); that reply stopped, it waits for the chat's next turn. One still
 * asking what a quit left it asking keeps what comes in its queue (joins). Nothing undoes a user Stop but the user. Messages from
 * agents (send_message) go in
 * as soon as the chat's agent accepts input (deliver), and so does what the app tells it of a move (note), which starts no turn.
 * Commands run from a reply's ▶ report back to that chat (terminalRan).
 */

/** How much of the end of what a background command printed its report quotes. */
const OUTPUT_LINES = 30;
const OUTPUT_CHARS = 3000;

/** How much of the end of what a command run from a chat's reply printed its chat gets. */
const RAN_LINES = 200;
const RAN_CHARS = 20_000;

/** A report: what it's of (an agent's worktree, a background command or agent, a message), when that ended, its text, and whether it starts a turn. */
type Report = { of: string; at: number; text: string; wake: boolean };
/** A chat's: the reports that came as it replied. */
const held = new Map<string, Report[]>();
/** What a report's of: when its chat was last shown it ended. */
const seen = new Map<string, number>();
/** The chat's been shown that what a report's of ended (check_background): a report of it held for it isn't sent. */
export function shown(of: string): void {
  seen.set(of, Date.now());
}

/** The recipient's original parent, not necessarily the sender. Main has none. */
type Sender = { fromAgent: NonNullable<Message["fromAgent"]>; parentId?: string | undefined };

/** A worktree can move while a report waits. Keep the report for when it's restored, without starting a turn. */
async function canWake(thread: Thread, from?: Sender): Promise<boolean> {
  if (await data.store.worktreeArchived(thread.worktreePath)) {
    if (from) throw new Error("This chat is no longer available.");
    return false;
  }
  // Cut off by a lost connection, it has what comes meanwhile as it goes on (backOnline.ts), not a turn that'd fail as the last did.
  if (thread.failed?.offline && !from) return false;
  return !going(thread.id)?.stopped && (!thread.stopped || (!!from && thread.stopped.by === "parent"));
}

/**
 * Whether a message waits in the queue of the chat's reply, to be taken in: one that wakes it (`woken`), by one going; a note, by one
 * only asked for too; any, by the one that goes on once the user's answered what a quit left it asking (main/keptAsks.ts), kept
 * with the chat meanwhile, however long that is, as the reply that asked would have taken it in, or by the one about to go on by
 * itself after a quit (main/resumeAfterQuit.ts).
 */
function joins(chat: string, woken: boolean, isNote: boolean): boolean {
  const reply = going(chat);
  if (!reply && (keptBy().includes(chat) || goingOnSoon.has(chat))) return true;
  return !reply?.over && (isNote ? replyingThreads().includes(chat) : woken && !!reply);
}

/**
 * Decide while saving, in order with the reply's writes. A live reply takes the app's message from the same durable queue
 * as a user's steer, even during startup or with a CLI that can't steer mid-turn. Settlement drains anything it missed. A
 * `note` goes into that queue too, and wakes nothing (Message.quiet).
 */
async function post(chat: string, text: string, wake: boolean | "note", from?: Sender) {
  const quiet = wake === "note" && { quiet: true as const };
  const result = await data.store
    .update(chat, async (thread) => {
      // A review has a single turn. Late results must not restart it after its worktree has gone.
      if (thread.archivedAt || thread.reviewRun) throw new Error("This chat is no longer available.");
      const woken = wake === true && (await canWake(thread, from));
      // Save the instruction and its obligation to report in one write.
      // A previous turn could otherwise finish between the two writes.
      if (woken && from?.parentId) {
        thread.owed = true;
        thread.parentId ??= from.parentId;
      }
      const now = Date.now();
      thread.updatedAt = now;
      const entry = { id: randomUUID(), text, createdAt: now, app: true as const, ...quiet, ...(from && { fromAgent: from.fromAgent }) };
      if (joins(chat, woken, !!quiet)) {
        (thread.steers ??= []).push(entry);
        return "queued";
      }
      thread.messages.push(from ? { ...entry, role: "user" } : { ...appMessage(text, [], now), ...quiet });
      return woken ? "wake" : "saved";
    })
    .catch((err: unknown) => {
      // Automatic reports can outlive their chat. A direct message mustn't claim success on a failed write.
      if (from) throw err;
      return null;
    });
  if (!result) return;
  if (result === "queued") going(chat)?.onQueued?.();
  emit("state:changed");
  if (result === "wake") replyTo(chat);
  if (result === "saved") emit("chat:saved", chat);
  return result;
}

/** Reports as the chat's next messages, in turn: the last of them that starts a turn starts it, once those before it are in. */
async function postAll(chat: string, reports: { text: string; wake: boolean }[]): Promise<void> {
  const last = reports.map((r) => r.wake).lastIndexOf(true);
  for (const [i, r] of reports.entries()) await post(chat, r.text, i === last);
}

/** A report to `chat`: it starts the chat's turn (`wake`; else it's for the next), or, while it's replying, waits for that reply's end. */
async function arrived(chat: string, r: Report): Promise<void> {
  // Not replying: it starts its turn (unless you stopped it).
  if (!replyingThreads().includes(chat)) await post(chat, r.text, r.wake);
  else held.set(chat, [...(held.get(chat) ?? []).filter((h) => h.of !== r.of), r]);
}

/** A report (`text`) to `chat` of what ended `at` (`of`): it starts the chat's turn, or, while it's replying, waits for that reply's end. */
export const report = (chat: string, of: string, at: number, text: string): Promise<void> => arrived(chat, { of, at, text, wake: true });

/** A line (`text`) to `chat` of how one it set working ended (`of`, `at`): in its chat, waking nothing; while it's replying, once it's done. */
export const line = (chat: string, of: string, at: number, text: string): Promise<void> => arrived(chat, { of, at, text, wake: false });

/** Same delivery in every direction, independent of the completion batch. */
export const deliver = (chat: string, text: string, from: Sender) => post(chat, text, true, from);

/**
 * What the user did with `chat` or one it's with (a move: sessionMoves.ts), told as it happens: a reply going takes it in at its
 * next step, from the saved queue a message from another agent waits in (deliver; the user's call, Dec 25: "cant we reuse
 * whatever we're doign to "queue" messages to other agents"), so a quit doesn't lose it; with none going, it's in the chat for
 * its next turn. It starts no turn, and keeps none going (the user's call, Dec 22: "a line").
 */
export const note = (chat: string, text: string) => post(chat, text, "note");

/** A chat's reply ended: the reports held as it replied, of what it hasn't been shown since; stopped, they wait for its next turn. */
export async function reportsHeld(chat: string, outcome: ReplyOutcome): Promise<void> {
  const reports = held.get(chat) ?? [];
  held.delete(chat);
  const unseen = reports.filter((r) => (seen.get(r.of) ?? 0) < r.at);
  await postAll(chat, unseen.map((r) => ({ text: r.text, wake: r.wake && outcome !== "stopped" })));
}

/**
 * Reports to `chat`, together (its children's, agent/agents.ts): all in, then one turn for them all; or, while
 * it's replying, each waits for that reply's end. One of what it's been shown since isn't sent.
 */
export async function reportAll(chat: string, reports: { of: string; at: number; text: string }[]): Promise<void> {
  const unseen = reports.filter((r) => (seen.get(r.of) ?? 0) < r.at);
  if (!replyingThreads().includes(chat)) return postAll(chat, unseen.map((r) => ({ text: r.text, wake: true })));
  for (const r of unseen) held.set(chat, [...(held.get(chat) ?? []).filter((h) => h.of !== r.of), { ...r, wake: true }]);
}

/** `text` as a code block, its fence longer than any run of backticks in it. */
const fenced = (text: string, lang = "") => {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((run) => run[0].length + 1)));
  return `${fence}${lang}\n${text}\n${fence}`;
};

/** The end of what a command printed: its last lines, each as it was left (a progress line rewritten in place, its last), no colors. */
function printedEnd(output: string): string {
  const lines = stripVTControlCharacters(output).replace(/\r\n/g, "\n").split("\n").map((line) => line.slice(line.lastIndexOf("\r") + 1));
  const end = lines.slice(-OUTPUT_LINES).join("\n").trim();
  return end.length > OUTPUT_CHARS ? `…${end.slice(-OUTPUT_CHARS)}` : end;
}

/**
 * A background command (bash's run_in_background, a preview's server) ended on its own, not stopped: its report to its chat,
 * "[agent report] Background command "npm test" failed (exit code 1)", then its task, all of its command if that line cuts it
 * short, and the end of what it printed. Its project's secrets are hidden already (redact).
 */
export function commandEnded(chat: string, ended: CommandEnded): void {
  const command = ended.command.trim();
  const line = command.replace(/\s+/g, " ");
  const named = line.length > 60 ? `${line.slice(0, 59)}…` : line;
  const how = ended.signal ? `was killed (${ended.signal})` : `${ended.exitCode === 0 ? "finished" : "failed"} (exit code ${ended.exitCode})`;
  const printed = printedEnd(ended.output);
  const text = [
    `[agent report] Background command "${named}" ${how}`,
    "",
    `- Its id: ${ended.id}`,
    ...(named === command ? [] : ["", "Its command:", "", fenced(command, "bash")]),
    "",
    ...(printed ? ["The end of its output:", "", fenced(printed)] : ["It printed nothing."]),
  ].join("\n");
  void report(chat, ended.id, Date.now(), text).catch((err: unknown) => console.error("A background command's report failed:", err));
}

/**
 * A command the user ran in the terminal from a chat's reply (its ▶, terminal.ts) ended: what it printed, as context for the
 * chat's agent, "[terminal] Ran npm test in the terminal (exit code 1)", then its output (its last 200 lines, as the terminal
 * showed them). Resume the chat on success or failure, after the current reply if one is still going.
 */
export function terminalRan(ran: CommandRan): void {
  const lines = ran.output ? ran.output.split("\n") : [];
  const end = lines.slice(-RAN_LINES).join("\n");
  const printed = [...(lines.length > RAN_LINES ? [`Its last ${RAN_LINES} lines:`, ""] : []), fenced(end.length > RAN_CHARS ? `…${end.slice(-RAN_CHARS)}` : end)];
  const code = ran.exitCode === null ? "" : ` (exit code ${ran.exitCode})`;
  const text = [`[terminal] Ran ${ran.command.replace(/\s+/g, " ").trim()} in the terminal${code}`, "", ...(lines.length > 0 ? printed : ["It printed nothing."])].join("\n");
  void report(ran.chat, `terminal ${randomUUID()}`, Date.now(), text).catch((err: unknown) => console.error("A terminal command's output couldn't be added to its chat:", err));
}
