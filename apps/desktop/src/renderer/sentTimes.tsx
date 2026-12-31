import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";

/**
 * When a chat's messages were sent, by their IDs, as saved (Message.createdAt): what a message shows pointed at (UserBubble's
 * MessageTime). A message's own time is read by it alone, so one saved draws only its own message again, never the chat's others.
 */
class Times {
  private sent = new Map<string, number>();
  private listeners = new Set<() => void>();
  private changed = false;
  private taken: readonly unknown[] | null = null;

  /**
   * Taken as the chat's drawn, before its messages are: those drawn read them at once; those drawn already hear of it (`told`).
   * The same messages as last time (a reply streaming draws the chat again, its saved ones as they were): nothing to look at.
   */
  take(messages: readonly { id: string; createdAt: number }[]) {
    if (messages === this.taken) return;
    this.taken = messages;
    for (const { id, createdAt } of messages) {
      if (this.sent.get(id) === createdAt) continue;
      this.sent.set(id, createdAt);
      this.changed = true;
    }
  }

  told() {
    if (!this.changed) return;
    this.changed = false;
    for (const listener of this.listeners) listener();
  }

  at = (id: string) => this.sent.get(id);

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
}

const TimesOf = createContext<Times | null>(null);
const none = () => () => {};

/** Around a chat's messages (`messages`, as saved): when each was sent, for each to show. */
export function SentTimes({ messages, children }: { messages: readonly { id: string; createdAt: number }[]; children: ReactNode }) {
  const [times] = useState(() => new Times());
  times.take(messages);
  useLayoutEffect(() => times.told(), [times, messages]);
  return <TimesOf.Provider value={times}>{children}</TimesOf.Provider>;
}

/** When the message `id` was sent; none till it's saved, nor outside a chat that knows (a queued message, a teammate's chat). */
export function useSentAt(id: string | undefined): number | undefined {
  const times = useContext(TimesOf);
  return useSyncExternalStore(times?.subscribe ?? none, () => (id && times ? times.at(id) : undefined));
}
