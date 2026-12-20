import type { UIMessage } from "ai";
import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { use, useId, useState, type ReactNode } from "react";
import { senderLabel } from "../shared/specState";
import type { Message } from "../shared/types";
import { ChatButton, CopyButton } from "./Markdown";
import { MessageSender, useMessageFold } from "./MessageText";
import { useAppState } from "./queries";
import { MenuOn } from "./RightClickMenu";
import { tabNameOf } from "./shell";
import { Tip } from "./Tip";
import { CallIcon, failedCall, inputOf, isRecord, menuOf, PendingRequests, running, type Part } from "./ToolCall";
import { Caret } from "./ui/Caret";

type Source = NonNullable<Message["viaChat"]>;

/** Attribution comes only from the saved message, never a prefix in the words the agent wrote. */
export function messageAuthor(message: UIMessage, remote: boolean) {
  const sender = senderLabel(message, remote);
  const source = isRecord(message.metadata) && message.metadata.viaChat;
  let viaChat: Source | undefined;
  if (source === true) viaChat = true;
  else if (isRecord(source) && typeof source.id === "string" && typeof source.title === "string") viaChat = { id: source.id, title: source.title };
  return { sender, viaChat };
}

interface IncomingProps {
  viaChat: Source;
  sender?: string | undefined;
  text: string;
  mark?: ReactNode;
  /** Show the pending request before the recipient decides, not a later copy in the transcript. */
  defaultOpen?: boolean;
  /** Revoke is the sender’s only action on a pending request. */
  hideCopy?: boolean;
}

/** The recipient, from a queued steer or request through to the saved transcript and its Spec item. */
export function IncomingMessage({ viaChat, sender, ...props }: IncomingProps) {
  const source = viaChat === true ? { title: sender || "another agent", sender } : viaChat;
  return <ChatMessage {...props} {...source} />;
}

const LABEL = {
  sending: "Sending a message to", waiting: "Waiting for you", sent: "Sent a message to", queued: "Queued a message for",
  requested: "Requested ·", declined: "Declined ·", failed: "Couldn’t send a message to", unknown: "Delivery unconfirmed ·",
};

/** A completed tool call need not mean a sent message. Only the actual result can say that. */
function statusOf(part: Part, status: unknown, waiting: boolean): keyof typeof LABEL {
  if (waiting || part.state === "approval-requested") return "waiting";
  if (running(part) || (part.state === "output-available" && part.preliminary)) return "sending";
  if (part.state === "approval-responded") return part.approval.approved ? "sending" : "declined";
  if (part.state === "output-denied") return "declined";
  if (part.state === "output-error") return failedCall(part) ? "failed" : "declined";
  if (status === "sent" || status === "queued" || status === "requested" || status === "declined") return status;
  return "unknown";
}

export function OutgoingMessage({ part }: { part: Part }) {
  const input = inputOf(part);
  const output = part.state === "output-available" && isRecord(part.output) ? part.output : {};
  const waiting = running(part) && use(PendingRequests).some((request) => request.id === part.toolCallId);
  const status = statusOf(part, output.status, waiting);
  const id = output.id ?? input.id;
  const title = typeof output.title === "string" ? output.title : "";
  const by = typeof output.by === "string" ? output.by : "";
  const destination = by ? { title: `${title} · ${by}` } : { title, id: typeof id === "string" ? id : "" };
  return <ChatMessage {...destination} text={typeof input.message === "string" ? input.message : ""} call={part} status={status} />;
}

interface ChatMessageProps extends Omit<IncomingProps, "viaChat"> {
  id?: string;
  title: string;
  call?: Part;
  status?: keyof typeof LABEL;
}

/** Only a chat that can be opened here has a link. Never link to a guessed remote ID. */
function useChatName(id: string | undefined, title: string) {
  const state = useAppState();
  const local = id && state?.threads.find((thread) => thread.id === id);
  if (!local || !state) return { name: title || "another chat" };
  return { name: tabNameOf(state, local.id) ?? (title || local.title), chat: local.id };
}

type RouteProps = ChatMessageProps & { markId: string | undefined; open: boolean; toggle: () => void };

/** The disclosure and chat link are separate controls. Only the disclosure extends to the edges of the row. */
function MessageRoute({ id, title, sender, status, text, markId, open, toggle }: RouteProps) {
  const { name, chat } = useChatName(id, title);
  const labelId = useId();
  const link = status !== "waiting" && chat;
  const label = (
    <>
      {status ? LABEL[status] : "Received a message from"}
      {status !== "waiting" && !link && <> <bdi>{name}</bdi>{sender && " via agent"}</>}
    </>
  );
  return (
    <span className="chat-message-route" id={labelId} aria-live={status ? "polite" : undefined}>
      {text ? (
        <Tip cut label={<bdi>{name}</bdi>}>
          <button type="button" className="chat-message-toggle label" aria-labelledby={labelId} aria-describedby={markId} aria-expanded={open} onClick={toggle}>
            {label}
          </button>
        </Tip>
      ) : <span className="label">{label}</span>}
      {link && <> <ChatButton chat={link} cut><bdi>{name}</bdi></ChatButton></>}
    </span>
  );
}

function ChatMessage(props: ChatMessageProps) {
  const { text, sender, mark, defaultOpen, hideCopy = false, call, status } = props;
  const [open, setOpen] = useState(!!defaultOpen);
  const id = useId();
  const markId = mark ? id : undefined;
  const row = (
    <div className={clsx("chat-message", call ? "outgoing" : "incoming", mark && "spec-message")} data-status={status}>
      <div className="chat-message-head">
        {status ? <CallIcon icon={ArrowUpRight} failed={status === "failed"} busy={status === "sending"} waiting={status === "waiting"} /> : <ArrowDownLeft size={13} aria-hidden />}
        {sender && <MessageSender name={sender} />}
        <MessageRoute {...props} markId={markId} open={open} toggle={() => setOpen(!open)} />
        {text && <Caret open={open} />}
        {mark && <span id={markId} className="chat-message-mark">{mark}</span>}
      </div>
      {open && text && <MessageDetails text={text} hideCopy={hideCopy} />}
      {status === "failed" && call?.state === "output-error" && <p className="tool-call-error">{call.errorText}</p>}
    </div>
  );
  return call ? <MenuOn entries={() => menuOf(call)}>{row}</MenuOn> : row;
}

/** Measure for See more only when the words are mounted. Copy always takes the whole message. */
function MessageDetails({ text, hideCopy }: Pick<IncomingProps, "text" | "hideCopy">) {
  const { words, more, fold } = useMessageFold(text);
  return (
    <div className={clsx("chat-message-details", fold)}>
      <div ref={words} className="message-text chat-message-body">{text}</div>
      <div className="chat-message-actions">
        {more}
        {!hideCopy && <CopyButton className="message-copy" text={text} what="the message" />}
      </div>
    </div>
  );
}
