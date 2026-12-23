import type { AppState, ThreadInfo } from "../shared/types";

/**
 * What a chat's agent is doing, by its tab's icon (ChatTabs), and a session's, by its row's (TaskRow RowState): the most
 * pressing of its chats' (the user's call, Dec 22: a tab "is basically a session", its row's state theirs "merged into one").
 * Asking you (a question or an approval its reply waits on, a teammate's request); cut off by a quit; at work (a reply, its
 * background agents, commands or subagents, its bots reviewing its worktree); or new to you (a reply for you ended since it
 * was last shown).
 */
export type ChatState = "asking" | "interrupted" | "running" | "new";

/** Most pressing first: a session's state is the first of these any of its chats is. */
const PRESSING: readonly ChatState[] = ["asking", "interrupted", "running", "new"];

/** What's going on in the app, as each chat's state is read from it: read once for all of them (goingOf). */
export type Going = Pick<AppState, "requests" | "teammateRequests" | "subagents" | "work"> & { replying: ReadonlySet<string>; reviewing: ReadonlySet<string> };

export function goingOf(state: AppState): Going {
  const reviewing = new Set(state.reviewRuns.filter((r) => r.review.state === "running").map((r) => r.task));
  return { requests: state.requests, teammateRequests: state.teammateRequests, subagents: state.subagents, work: state.work, replying: new Set(state.replying), reviewing };
}

/** A reply for you ended since it was last shown (one its agent owed the agent that asked it isn't: main/taskLife.ts finished). */
export const isNew = (chat: ThreadInfo) => (chat.finishedAt ?? 0) > (chat.seenAt ?? 0);

/** Asking you: a question or an approval its reply waits on, or a teammate's request. */
const asking = (chat: ThreadInfo, going: Going) => going.requests.some((r) => r.threadId === chat.id) || going.teammateRequests.some((r) => r.chatId === chat.id) || (!chat.archivedAt && chat.awaiting);

/** At work beside its reply: its background agents or commands, its subagents, its bots reviewing its worktree. */
const besides = (chat: ThreadInfo, going: Going) =>
  !!going.work[chat.id]?.some((w) => w.background && w.endedAt === null) || (going.subagents[chat.id] ?? 0) > 0 || (chat.worktreePath !== null && going.reviewing.has(chat.worktreePath));

/** A chat's state. `settled`: its session's marked done or canceled, so what a quit cut off is nothing to pick up again. */
export function chatState(chat: ThreadInfo, going: Going, settled = false): ChatState | null {
  if (asking(chat, going)) return "asking";
  const replying = going.replying.has(chat.id);
  if (!settled && !replying && chat.stopped?.by === "quit") return "interrupted";
  if (replying || besides(chat, going)) return "running";
  return isNew(chat) ? "new" : null;
}

/** A session's state, its row's: the most pressing of its chats' (`settled`, chatState's). */
export function sessionState(chats: readonly ThreadInfo[], going: Going, settled: boolean): ChatState | null {
  const states = new Set(chats.map((chat) => chatState(chat, going, settled)));
  return PRESSING.find((s) => states.has(s)) ?? null;
}

/** The one of a session's chats that finished last: Mark as unread makes it new again (its tab blue, so its row is). */
export const lastFinished = (chats: readonly ThreadInfo[]): ThreadInfo | null =>
  chats.reduce<ThreadInfo | null>((last, t) => ((t.finishedAt ?? 0) > (last?.finishedAt ?? 0) ? t : last), null);
