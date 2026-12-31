import type { FileUIPart, UIMessage } from "ai";
import { ArrowUp, X } from "lucide-react";
import { useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { savedLog } from "../shared/messages";
import type { Message, Steer, Thread } from "../shared/types";
import { api } from "./api";
import { IncomingMessage } from "./ChatMessage";
import { FileCards } from "./FileCards";
import { MessageText } from "./MessageText";
import { sendQueued } from "./sendQueued";
import { Tip } from "./Tip";
import { showError } from "./ui/ErrorPopups";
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

/** The user's own, typed in this chat's box: not a teammate's or an agent's (the app's never wait here: `waiting`). */
const mine = (s: Steer) => !s.inboxId && !s.viaChat && !s.fromAgent;

/**
 * The chat's messages waiting to be sent, at its end, each a message of its own (docs/design.md, Steering a reply; the user's
 * calls, Dec 23): the send-now queue's (Enter: they go 10 s after the newest, never counted down here), then the later one's
 * (⌘↩: once the turn's ended), grayed (the later one's more), each queue in the order they came. Each message, pointed at, has
 * its × at its left (Cancel: back in the box) and its send (at once). Under each queue, for that queue alone: Cancel queue and
 * Send queue (Cancel and Send with one message).
 * Back in the box, above what's typed there, never over it (`restore`). A teammate's or an agent's, waiting too, as it was:
 * nothing to take back.
 */
export function useSteers(thread: Thread, messages: UIMessage[], restore: (words: string, files?: FileUIPart[]) => void): ReactNode {
  /** Taken back (edit, ×): out of its queue in the frame its words go into the box, not when the chat's next state comes. */
  const [takenBack, setTakenBack] = useState<ReadonlySet<string>>(() => new Set());
  const steers = useMemo(() => waiting(thread.steers, messages).filter((s) => !takenBack.has(s.id)), [thread.steers, messages, takenBack]);
  if (steers.length === 0) return null;
  // In a queue, the user's own (Steer.queue). The rest shown sent, nothing to take back: another's, one being sent (Steer.sending,
  // the reply stopping for it), and one in no queue, taken in as the reply goes (as the app's).
  const queued = (s: Steer, queue: Steer["queue"]) => mine(s) && !s.sending && s.queue === queue;
  const now = steers.filter((s) => queued(s, "now"));
  const later = steers.filter((s) => queued(s, "later"));
  const back = (ids: string[]) => void api.unqueue(thread.id, ids).then((taken) => {
    if (taken.length === 0) return;
    setTakenBack((was) => new Set([...was, ...taken.map((s) => s.id)]));
    restore(taken.map((s) => s.text).filter(Boolean).join("\n\n"), taken.flatMap((s) => s.files ?? []));
  }).catch((err: unknown) => showError("Couldn’t take it out of the queue", err));
  const go = (ids: string[]) => void sendQueued(thread.id, ids).catch((err: unknown) => showError("Couldn’t send it", err));
  return (
    <div className="steers">
      {steers.filter((s) => !now.includes(s) && !later.includes(s)).map((steer) => <SteerRow key={steer.id} steer={steer} />)}
      {now.length > 0 && <Queue queue="now" steers={now} back={back} go={go} onFirstPoint={() => void api.waitAgain(thread.id).catch(() => {})} />}
      {later.length > 0 && <Queue queue="later" steers={later} back={back} go={go} />}
    </div>
  );
}

/** An icon button of a queue's: its words its tooltip and its name. */
function QueueButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tip label={label}>
      <button type="button" className="icon-button small" aria-label={label} onClick={onClick}>{children}</button>
    </Tip>
  );
}

interface QueueProps {
  queue: "now" | "later";
  /** Its messages: what its buttons cancel and send, the other queue's never. */
  steers: Steer[];
  back: (ids: string[]) => void;
  go: (ids: string[]) => void;
  /** The queue first pointed at, once while it waits (its first message the same): the send-now one's wait begun again. */
  onFirstPoint?: () => void;
}

/**
 * One of the user's queues, both alike (the user's calls, Dec 23: "visually sendnow stack buttons same as sendlater"): its
 * messages, a bubble each with its × and its send at its left ("instead of edit button should be x button"), then what cancels
 * or sends all of it, it alone (Mathew's call, Dec 31: "instead of cancel above it should say cancel queue for queue and act
 * accordingly and also send queue"; from Dec 23 till then, Cancel above and Send above, the later queue's taking the send-now
 * one's with it).
 */
function Queue({ queue, steers, back, go, onFirstPoint }: QueueProps) {
  const first = steers[0]?.id ?? null;
  const ids = steers.map((s) => s.id);
  const pointed = useRef<string | null>(null);
  const point = () => {
    if (!onFirstPoint || pointed.current === first) return;
    pointed.current = first;
    onFirstPoint();
  };
  return (
    <div className="steer-queue" data-queue={queue} role="group" aria-label={queue === "now" ? "Sending soon" : "Sending after this turn"} onPointerEnter={point}>
      {steers.map((steer) => (
        <div key={steer.id} className="user-message steer queued" data-message={steer.id}>
          <div className="queued-row">
            <span className="queued-actions">
              <QueueButton label="Cancel" onClick={() => back([steer.id])}><X size={14} /></QueueButton>
              <QueueButton label="Send now" onClick={() => go([steer.id])}><ArrowUp size={14} /></QueueButton>
            </span>
            {steer.text ? <MessageText title={null} text={steer.text} files={steer.files} /> : <FileCards className="message-files" files={steer.files ?? []} />}
          </div>
        </div>
      ))}
      {/* Words, not icons, always shown (the user's calls, Dec 23: "should always be visible not just on hover and be buttons
          with bg hover effect"; one message, "just say send/cancel"). */}
      <div className="steer-queue-actions">
        <button type="button" className="button small ghost" onClick={() => back(ids)}>{ids.length === 1 ? "Cancel" : "Cancel queue"}</button>
        <button type="button" className="button small ghost" onClick={() => go(ids)}>{ids.length === 1 ? "Send" : "Send queue"}</button>
      </div>
    </div>
  );
}

function SteerRow({ steer }: { steer: Steer }) {
  const message = steer.text ? (
    <UserBubble title={null} text={steer.text} files={steer.files} sender={steer.inboxId ? steer.sender?.name : undefined} />
  ) : (
    <div className="message-row"><FileCards className="message-files" files={steer.files ?? []} /></div>
  );
  return <div className="user-message steer">{steer.viaChat ? <IncomingMessage viaChat={steer.viaChat} sender={steer.sender?.name} text={steer.text} /> : message}</div>;
}
