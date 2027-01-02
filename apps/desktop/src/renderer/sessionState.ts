import { wasCutOff } from "../shared/cutOff";
import type { AppState, ThreadInfo } from "../shared/types";

/**
 * What a chat's agent is doing, by its tab's icon (ChatTabs) and its row's in the sidebar (TaskRow RowState), a session's
 * row its own chat's: each its own, never merged (the user's call, Dec 22: "just give each one its own state. Because the
 * user is able to see each state in the sidebar individually"). Asking you (a question or an approval its reply waits on, a
 * teammate's request); cut off, by a quit or by its reply failing; at work (a reply, its background agents, commands or subagents, its bots
 * reviewing its worktree); or new to you (a reply for you ended since it was last shown).
 */
export type ChatState = "asking" | "interrupted" | "running" | "new";

/** What's going on in the app, as each chat's state is read from it: read once for all of them (goingOf). */
export type Going = Pick<AppState, "requests" | "teammateRequests" | "subagents" | "work"> & { replying: ReadonlySet<string>; reviewing: ReadonlySet<string> };

export function goingOf(state: AppState): Going {
  const reviewing = new Set(state.reviewRuns.flatMap((r) => (r.review.state === "running" && r.task !== null ? [r.task] : [])));
  // A chat stopped is idle from the frame it's stopped, not once its agent's ended its turn (ThreadView).
  const replying = new Set(state.replying.filter((id) => !state.stopping.includes(id)));
  return { requests: state.requests, teammateRequests: state.teammateRequests, subagents: state.subagents, work: state.work, replying, reviewing };
}

/** A reply for you ended since it was last shown (one its agent owed the agent that asked it isn't: main/taskLife.ts finished). */
export const isNew = (chat: ThreadInfo) => (chat.finishedAt ?? 0) > (chat.seenAt ?? 0);

/** Asking you: a question or an approval its reply waits on, or a teammate's request. */
const asking = (chat: ThreadInfo, going: Going) => going.requests.some((r) => r.threadId === chat.id) || going.teammateRequests.some((r) => r.chatId === chat.id) || (!chat.archivedAt && chat.awaiting);

/** At work beside its reply: its background agents or commands, its subagents, its bots reviewing its worktree. */
const besides = (chat: ThreadInfo, going: Going) =>
  !!going.work[chat.id]?.some((w) => w.background && w.endedAt === null) || (going.subagents[chat.id] ?? 0) > 0 || (chat.worktreePath !== null && going.reviewing.has(chat.worktreePath));

/** A chat's state. `settled`: its session's marked done or canceled, so what was cut off is nothing to pick up again. */
export function chatState(chat: ThreadInfo, going: Going, settled = false): ChatState | null {
  if (asking(chat, going)) return "asking";
  const replying = going.replying.has(chat.id);
  if (!settled && !replying && wasCutOff(chat)) return "interrupted";
  if (replying || besides(chat, going)) return "running";
  return isNew(chat) ? "new" : null;
}

/** Whether a chat has something for you, whatever's going on beside it: a question, or a reply you haven't seen. */
export function waitsOnYou(state: AppState, id: string): boolean {
  const chat = state.threads.find((t) => t.id === id);
  return !!chat && (isNew(chat) || asking(chat, goingOf(state)));
}

/**
 * How many sessions signing out would stop (Settings › Account): each with a reply going, one waiting on you too (one still asking
 * what a quit left it asking: main/keptAsks.ts), or work beside it. A side chat's or a background agent's is its session's.
 */
export function runningSessions(state: AppState): number {
  const going = goingOf(state);
  const running = state.threads.filter((t) => !t.archivedAt && (going.replying.has(t.id) || !!t.asking?.length || besides(t, going)));
  return new Set(running.map((t) => t.sideOf ?? t.id)).size;
}

const PRESSING: ChatState[] = ["asking", "interrupted", "new", "running"];
/** Several chats' states in one: the most pressing, one waiting on you first, one at work last. */
export const pressing = (states: (ChatState | null)[]): ChatState | null => PRESSING.find((s) => states.includes(s)) ?? null;

