import type { UIMessage } from "ai";
import { useMemo, type ReactElement, type ReactNode } from "react";
import { savedLog } from "../shared/messages";
import type { Message, Steer, Thread } from "../shared/types";
import { IncomingMessage } from "./ChatMessage";
import { FileCards } from "./FileCards";
import { UserBubble } from "./UserBubble";

/** IDs of what the chat here shows: its messages, and those its replies took in (their steering messages). */
export function shownIds(messages: UIMessage[]): Set<string> {
  return new Set(messages.flatMap((m) => [m.id, ...m.parts.flatMap((part) => (part.type === "steering-message" ? [part.id] : []))]));
}

/** Agent reports share the delivery queue. Only a person's messages can be moved or taken back here. */
export function waiting(steers: Steer[] | undefined, messages: UIMessage[]): Steer[] {
  if (!steers) return [];
  const shown = shownIds(messages);
  return steers.filter((s) => !s.app && !shown.has(s.id));
}

/**
 * The chat here, then the steers saved as messages that it hasn't heard of yet (taken in before the reply says where, or sent as
 * it ended), where they'll be: at its end, so one goes from waiting to sent where it was, never a frame of it nowhere.
 */
export function withSent(messages: UIMessage[], saved: Message[], going: boolean): UIMessage[] {
  const shown = shownIds(messages);
  // While the turn is live, this also covers a save that beat startup or raced the turn ending.
  // Only bridge the saved tail. An Undo must not pull older messages into an unrelated stream.
  let from = saved.length;
  while (from > 0 && saved[from - 1]?.role === "user" && (going || saved[from - 1]?.steered)) from--;
  const sent = saved.slice(from).filter((m) => !shown.has(m.id) && !m.app);
  return sent.length > 0 ? [...messages, ...savedLog(sent)] : messages;
}

/** Keep the plan and requests (`activity`) above interruptions across the save and provider acknowledgement. The activity
 * line follows it all, the messages still waiting for delivery too (EndsWithActivity). */
export function withActivity(rows: ReactElement[], log: { shown: UIMessage[]; messages: UIMessage[]; saved: Message[] }, activity: ReactElement) {
  const { shown, messages, saved } = log;
  let at = shown.length;
  if (shown.at(-1)?.role === "user") {
    const ids = new Set<string>();
    for (let i = saved.length - 1; i >= 0; i--) {
      const m = saved[i];
      if (!m?.steered) break;
      if (!m.app) ids.add(m.id);
    }
    const last = messages.at(-1);
    if (last?.role === "assistant") {
      for (const part of last.parts) if (part.type === "steering-message") ids.add(part.id);
    }
    while (at > 0 && ids.has(shown[at - 1]?.id ?? "")) at--;
  }
  rows.splice(at, 0, activity);
  return rows;
}

/**
 * The chat's messages waiting to be taken in, in order, at its end: each already sent, as it shows, with nothing to take back or
 * move (the user's call, Dec 22: "user shouldnt be able to reorder them etc they should just get sent"). The user's own wait
 * only while the reply they interrupt stops (threads.ts interruptFor).
 */
export function useSteers(thread: Thread, messages: UIMessage[]): ReactNode {
  const steers = useMemo(() => waiting(thread.steers, messages), [thread.steers, messages]);
  if (steers.length === 0) return null;
  return <div className="steers">{steers.map((steer) => <SteerRow key={steer.id} steer={steer} />)}</div>;
}

function SteerRow({ steer }: { steer: Steer }) {
  const message = steer.text ? (
    <UserBubble title={null} text={steer.text} files={steer.files} sender={steer.inboxId ? steer.sender?.name : undefined} />
  ) : (
    <div className="message-row"><FileCards className="message-files" files={steer.files ?? []} /></div>
  );
  return <div className="user-message steer">{steer.viaChat ? <IncomingMessage viaChat={steer.viaChat} sender={steer.sender?.name} text={steer.text} /> : message}</div>;
}
