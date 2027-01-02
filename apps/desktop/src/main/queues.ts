import { interrupt, sendSteers } from "./ai";
import { store } from "./data";
import type { Handlers } from "./ipc";
import { cutting, going, goingOnSoon, stopGoing } from "./replies";
import { keptBy } from "./requests";
import { sendingNow, sendNext, takeBack, waitToSendNow } from "./steering";

/**
 * The user's queues of messages sent as a reply goes (docs/design.md, Sending while a reply goes; the user's calls, Dec 23): each
 * message its own, never joined; the send-now one (Enter) goes 10 s after the newest of it came, never counted down where the user
 * can see, into the reply going, which nothing's stopped for; the later one (⌘↩) once the reply's turn has ended (ai.ts settle).
 * Sent now (Send now, or Stop with them queued), all of it cuts what the agent's doing. With no reply going, a message goes at once
 * (the page sends it as a chat's, not a steer).
 */

/**
 * The reply going stopped for what's sent now, its agent not one to be cut into (or the reply stopped by the user, winding down):
 * before what's sent is saved as messages, so it can't take them in, and its end sends them and asks for the next (ai.ts settle).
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
 * The send-now queue's wait over (Enter): what's in it goes into the reply going, taken in at its next step as another's message is
 * (its loop's, a tool's result's, or at once: AppState.steering), nothing stopped for it (the user's calls, Dec 23: "it should
 * operate like a stanard cjhat"; Dec 25: "i dont want interrupt mode only now"). An agent with no way in as it goes (Cursor's)
 * leaves it queued, its Send now there, till its turn ends and sends it (ai.ts settle); one still starting takes it in once it says
 * how. A reply the user stopped is stopped for it; with no reply going, it's sent.
 */
async function flushNow(threadId: string): Promise<void> {
  const before = going(threadId);
  if (before && !before.takesInput && !before.stopped) {
    before.onTakesInput = () => void flushNow(threadId);
    return;
  }
  // Still asking what a quit left it asking (keptAsks.ts): it waits in its queue, as it would have for the reply that asked, for the
  // one that goes on once that's answered; about to go on by itself after the quit (resumeAfterQuit.ts), for that one, soon.
  if (!before && keptBy().includes(threadId)) return;
  if (!before && goingOnSoon.has(threadId)) return sendNowSoon(threadId);
  if (!(await sendingNow(threadId))) return;
  const reply = going(threadId);
  if (reply?.takesInput && !reply.stopped) reply.onQueued?.();
  else if (reply) interruptFor(threadId);
  else await sendSteers(threadId);
}

/** The send-now queue's wait begun (again), from now. */
export const sendNowSoon = (threadId: string) => waitToSendNow(threadId, (id) => void flushNow(id));

/**
 * What's being sent now, whatever the agent's doing (the user's ask, Dec 26: every provider "can properly be both steered and 'Send
 * now'ed"): that's cut, a tool's call as it runs too, and it's answered at once, in the same reply, where its agent can be cut into
 * (Steered.cutIn); else the reply's stopped for it, and the next answers it, taking in what's left queued as this one would have. A
 * reply that ended meanwhile has it already. One still asking what a quit left it asking (keptAsks.ts) has all of that put away,
 * its calls stopped, as the reply that asked would have been cut (a question too: a message sent as it shows puts it away itself,
 * sendNowAtOnce), and the next answers what's sent.
 */
async function cutIn(threadId: string): Promise<void> {
  const reply = going(threadId);
  if (!reply && !keptBy().includes(threadId)) return sendSteers(threadId);
  if (!reply) {
    // What's sent now is the next turn's; the rest waits for its end, as a reply cut for it leaves them (ai.ts settle). At work
    // throughout, as a reply cut for it is: never stopping, nor idle, between the two.
    cutting.add(threadId);
    try {
      await interrupt(threadId, true);
      return await sendSteers(threadId, "interrupted");
    } finally {
      cutting.delete(threadId);
    }
  }
  if (!reply.stopped && (await reply.cutIn?.())) return;
  if (going(threadId) !== reply) return;
  interruptFor(threadId);
  sendNowSoon(threadId);
}

/**
 * The send-now queue sent with no wait: the agent's waiting on the user (a question of its this message puts away), or stopping. One
 * that takes input as it goes has it with what the question says; so does one still asking what a quit left it asking, its reply
 * going on once the question's put away (keptAsks.ts), or, with more asked, once that's answered.
 */
export async function sendNowAtOnce(threadId: string): Promise<void> {
  if (going(threadId)?.takesInput) return flushNow(threadId);
  const kept = !going(threadId) && keptBy().includes(threadId);
  if ((await sendingNow(threadId)) && !kept) await cutIn(threadId);
}

export const queueHandlers = {
  unqueue: (threadId, ids) => takeBack(threadId, ids),
  sendQueued: async (threadId, ids) => {
    // Not in a queue any more: its agent has them, and may not have read them (cli-agents/delivery.ts), or has taken them in.
    if ((await sendNext(threadId, ids)) || going(threadId)?.cutIn) await cutIn(threadId);
  },
  // The send-now queue first pointed at: its wait begun again (the user's call, Dec 23: "send now queue should reset timer again
  // if users mouse moves over the queue the first time it moves over only").
  waitAgain: async (threadId) => {
    if ((await store.whole(threadId).catch(() => null))?.steers?.some((s) => s.queue === "now" && !s.sending)) sendNowSoon(threadId);
  },
} satisfies Partial<Handlers>;
