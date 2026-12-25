import { sendSteers } from "./ai";
import { store } from "./data";
import type { Handlers } from "./ipc";
import { going, stopGoing } from "./replies";
import { sendingNow, sendNext, takeBack, waitToSendNow } from "./steering";

/**
 * The user's queues of messages sent as a reply goes (docs/design.md, Steering a reply; the user's calls, Dec 23): each message
 * its own, never joined; the send-now one (Enter) goes 10 s after the newest of it came, never counted down where the user can
 * see, into the reply going; the later one (⌘↩) once the reply's turn has ended (ai.ts settle). With no reply going, a
 * message goes at once (the page sends it as a chat's, not a steer).
 */

/**
 * The reply going stopped for the send-now queue, its agent with no way in as it goes (or stopped by the user, winding down):
 * before what's in it is saved as messages, so it can't take them in, and its end sends them and asks for the next (ai.ts settle).
 */
export function interruptFor(threadId: string): void {
  const reply = going(threadId);
  if (!reply) return;
  // A message after a Stop (ai.ts interrupt) is answered all the same.
  reply.halted = false;
  if (reply.over || reply.interrupted) return;
  reply.interrupted = true;
  void stopGoing(threadId, reply, false);
}

/**
 * The send-now queue's wait over, or a queued message's send pressed: what's in that queue goes into the reply going, taken in at
 * its next step as another's message is (its loop's, a tool's result's, or at once: AppState.steering), nothing stopped for it
 * (the user's call, Dec 23: "it should operate like a stanard cjhat"; a reply stopped for it left its agent's own record a reply
 * it never wrote, "No response requested.", which it then apologized for). An agent with no way in, or a reply the user
 * stopped, is stopped for it (interruptFor); with no reply going, it's sent.
 */
async function flushNow(threadId: string): Promise<void> {
  if (!(await sendingNow(threadId))) return;
  const reply = going(threadId);
  if (reply?.takesInput && !reply.stopped) reply.onQueued?.();
  else if (reply) interruptFor(threadId);
  else await sendSteers(threadId);
}

/** The send-now queue's wait begun (again), from now. */
export const sendNowSoon = (threadId: string) => waitToSendNow(threadId, (id) => void flushNow(id));

/** The send-now queue sent with no wait: the agent's waiting on the user (a question of its this message puts away). */
export const sendNowAtOnce = (threadId: string) => flushNow(threadId);

export const queueHandlers = {
  unqueue: (threadId, ids) => takeBack(threadId, ids),
  sendQueued: async (threadId, ids, stop) => {
    // Stop's: the reply's stopped first, so it takes none of them in; its end sends them, the next turn (ai.ts settle).
    if (stop) interruptFor(threadId);
    await sendNext(threadId, ids);
    await flushNow(threadId);
  },
  // The send-now queue first pointed at: its wait begun again (the user's call, Dec 23: "send now queue should reset timer again
  // if users mouse moves over the queue the first time it moves over only").
  waitAgain: async (threadId) => {
    if ((await store.whole(threadId).catch(() => null))?.steers?.some((s) => s.queue === "now" && !s.sending)) sendNowSoon(threadId);
  },
} satisfies Partial<Handlers>;
