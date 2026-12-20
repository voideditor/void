import { replyTo } from "../ai";
import { emit } from "../ipc";
import { going } from "../replies";
import { stateChanged } from "../state";
import type { Incoming } from "../steering";

/** Once an incoming message is durable, show it and ask for a turn unless it's queued or the user pressed Stop. */
export function incomingSaved(threadId: string, result: Incoming): "sent" | "queued" {
  const reply = going(threadId);
  const paused = result === "saved" || (result !== "queued" && result.viaChat && reply?.stopped);
  if (paused) emit("chat:saved", threadId);
  else if (result === "queued" || (reply && !reply.over)) reply?.onQueued?.();
  else replyTo(threadId);
  stateChanged();
  return paused || result === "queued" ? "queued" : "sent";
}
