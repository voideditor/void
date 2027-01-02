import type { FileUIPart, UIMessage } from "ai";
import { ArrowUp, Pencil } from "lucide-react";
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
 * (⌘↩: once the turn's ended), the later queue's alone grayed (docs/design.md, Dimmed), each queue in the order they came; then one
 * Edit and one Send for all of them (Queues).
 * Back in the box, above what's typed there, never over it (`restore`). A teammate's or an agent's, waiting too, as it was:
 * nothing to take back.
 */
export function useSteers(thread: Thread, messages: UIMessage[], restore: (words: string, files?: FileUIPart[]) => void): ReactNode {
  /** Taken back (Edit): out of its queue in the frame its words go into the box, not when the chat's next state comes. */
  const [takenBack, setTakenBack] = useState<ReadonlySet<string>>(() => new Set());
  const steers = useMemo(() => waiting(thread.steers, messages).filter((s) => !takenBack.has(s.id)), [thread.steers, messages, takenBack]);
  if (steers.length === 0) return null;
  // In a queue, the user's own (Steer.queue). The rest shown sent, nothing to take back: another's, one being sent (Steer.sending,
  // the reply stopping for it), and one in no queue, taken in as the reply goes (as the app's).
  const queued = (s: Steer, queue: Steer["queue"]) => mine(s) && !s.sending && s.queue === queue;
  const now = steers.filter((s) => queued(s, "now"));
  const later = steers.filter((s) => queued(s, "later"));
  const edit = (ids: string[]) => void api.unqueue(thread.id, ids).then((taken) => {
    if (taken.length === 0) return;
    setTakenBack((was) => new Set([...was, ...taken.map((s) => s.id)]));
    restore(taken.map((s) => s.text).filter(Boolean).join("\n\n"), taken.flatMap((s) => s.files ?? []));
  }).catch((err: unknown) => showError("Couldn’t take it out of the queue", err));
  const send = (ids: string[]) => void sendQueued(thread.id, ids).catch((err: unknown) => showError("Couldn’t send it", err));
  return (
    <div className="steers">
      {steers.filter((s) => !now.includes(s) && !later.includes(s)).map((steer) => <SteerRow key={steer.id} steer={steer} />)}
      {now.length + later.length > 0 && <Queues now={now} later={later} onEdit={edit} onSend={send} onFirstPoint={() => void api.waitAgain(thread.id).catch(() => {})} />}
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

interface Queued {
  /** Back in the box, to change; and sent now. */
  onEdit: (ids: string[]) => void;
  onSend: (ids: string[]) => void;
}

interface QueuesProps extends Queued {
  now: Steer[];
  later: Steer[];
  /** First pointed at, once while the send-now queue waits (its first message the same): that queue's wait begun again. */
  onFirstPoint: () => void;
}

/**
 * The user's queues, one stack, and under it one pair of icons for all of it, always shown (Andrew's calls, Dec 23: "just have 1 pair of
 * buttons that appears after all the queued messages", "icons with tooltips instead of the words"; Dec 31, again, over Cancel above and Send
 * above under each queue). Of several, each has its own at its left, pointed at ("make it so individual ones can be sent now too, using
 * icons on the left"); one alone has the pair's.
 */
function Queues({ now, later, onEdit, onSend, onFirstPoint }: QueuesProps) {
  // As they're shown, so Edit's words and Send's messages come in that order.
  const ids = [...now, ...later].map((s) => s.id);
  const several = ids.length > 1;
  const first = now[0]?.id;
  const pointed = useRef<string | null>(null);
  // As the pointer moves, not as it comes in: it may be over the stack already as a send-now message joins it.
  const point = () => {
    if (!first || pointed.current === first) return;
    pointed.current = first;
    onFirstPoint();
  };
  return (
    <div className="steer-stack" onPointerMove={point}>
      {now.length > 0 && <Queue queue="now" steers={now} several={several} onEdit={onEdit} onSend={onSend} />}
      {later.length > 0 && <Queue queue="later" steers={later} several={several} onEdit={onEdit} onSend={onSend} />}
      <div className="steer-queue-actions">
        <QueueButton label={several ? "Edit all" : "Edit"} onClick={() => onEdit(ids)}><Pencil size={14} /></QueueButton>
        <QueueButton label={several ? "Send all" : "Send now"} onClick={() => onSend(ids)}><ArrowUp size={14} /></QueueButton>
      </div>
    </div>
  );
}

/** One of the user's queues: its messages, a bubble each, its own Edit and Send at its left where there are others. */
function Queue({ queue, steers, several, onEdit, onSend }: Queued & { queue: "now" | "later"; steers: Steer[]; several: boolean }) {
  return (
    <div className="steer-queue" data-queue={queue} role="group" aria-label={queue === "now" ? "Sending soon" : "Sending after this turn"}>
      {steers.map((steer) => (
        <div key={steer.id} className="user-message steer queued" data-message={steer.id}>
          <div className="queued-row">
            {several && (
              <span className="queued-actions">
                <QueueButton label="Edit" onClick={() => onEdit([steer.id])}><Pencil size={14} /></QueueButton>
                <QueueButton label="Send now" onClick={() => onSend([steer.id])}><ArrowUp size={14} /></QueueButton>
              </span>
            )}
            {steer.text ? <MessageText title={null} text={steer.text} files={steer.files} /> : <FileCards className="message-files" files={steer.files ?? []} />}
          </div>
        </div>
      ))}
    </div>
  );
}

function SteerRow({ steer }: { steer: Steer }) {
  const message = steer.text ? (
    <UserBubble title={null} text={steer.text} files={steer.files} sender={steer.inboxId ? steer.sender?.name : undefined} />
  ) : (
    <div className="message-row"><FileCards className="message-files" files={steer.files ?? []} /></div>
  );
  // Another chat's isn't the user's message: none of their stack's spacing, or their last message's buttons moving for it.
  if (steer.viaChat) return <div className="steer"><IncomingMessage viaChat={steer.viaChat} sender={steer.sender?.name} text={steer.text} /></div>;
  return <div className="user-message steer">{message}</div>;
}
