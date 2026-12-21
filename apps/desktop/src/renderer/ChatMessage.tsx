import type { UIMessage } from "ai";
import clsx from "clsx";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { use, useId, useState, type ReactNode } from "react";
import { senderLabel } from "../shared/specState";
import type { Message, MessagePermission } from "../shared/types";
import { ChatButton, CopyButton } from "./Markdown";
import { useMessageReceipt } from "./messageReceipts";
import { MessageSender, useMessageFold } from "./MessageText";
import { useAppState } from "./queries";
import { MenuOn } from "./RightClickMenu";
import { useSharedChat } from "./sharedChatLink";
import { tabNameOf } from "./shell";
import { ActivityDot } from "./stateIcons";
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
  else if (isRecord(source) && typeof source.sharedId === "string") viaChat = { sharedId: source.sharedId };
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
  /** Permission cards and pending outbox rows have their own actions below the message. */
  hideCopy?: boolean;
}

/** The recipient, from a queued steer or request through to the saved transcript and its Spec item. */
export function IncomingMessage({ viaChat, sender, ...props }: IncomingProps) {
  if (viaChat !== true && "id" in viaChat) return <ChatMessage {...props} {...viaChat} />;
  const sharedId = viaChat === true ? undefined : viaChat.sharedId;
  return <ChatMessage {...props} sharedId={sharedId} title="" sender={sender ?? "Teammate"} />;
}

/** Only the checked request provides these controls. The tool input is never an authorization. */
export function SendMessage({ request, answer }: { request: MessagePermission; answer: (send: boolean) => void }) {
  const { chatId, by, title, text } = request;
  return (
    <div className="message-row chat-request pending-request" role="group" aria-label={`Send message to ${by}’s agent ${title}`}>
      <ChatMessage sharedId={chatId} sender={by} title={title} text={text} status="confirm" defaultOpen hideCopy />
      {/* What it is, then its buttons on the line under it, at the row's left as every ask's are, the main one first. */}
      <div className="chat-request-actions">
        <span className="field-about"><ActivityDot activity="asking" />Message permission</span>
        <button type="button" className="button small primary" onClick={() => answer(true)}>Approve</button>
        <button type="button" className="button small" onClick={() => answer(false)}>Reject</button>
      </div>
    </div>
  );
}

const sendHeadline = "Send a message to";
const LABEL = {
  confirm: sendHeadline, requested: `Requested · ${sendHeadline}`,
  sending: "Sending a message to", waiting: "Waiting for you", sent: "Sent a message to", queued: "Queued a message for",
  declined: "Declined ·", revoked: "Revoked ·", failed: "Couldn’t send a message to", unknown: "Delivery unconfirmed ·",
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
  const request = running(part) && use(PendingRequests).find((r) => r.id === part.toolCallId);
  if (request && request.kind === "message") return null;
  const status = statusOf(part, output.status, !!request);
  const target = output.id ?? input.id;
  const id = typeof target === "string" ? target : "";
  const title = typeof output.title === "string" ? output.title : "";
  const by = typeof output.by === "string" ? output.by : "";
  const destination = by ? { title, sharedId: id, sender: by } : { title, id };
  const props = { ...destination, text: typeof input.message === "string" ? input.message : "", call: part };
  if (status !== "requested") return <ChatMessage {...props} status={status} />;
  // Older sends lack a receipt. Two messages with identical text can have opposite decisions.
  if (typeof output.inboxId !== "string" || !id) return <ChatMessage {...props} status="unknown" />;
  return <RequestedMessage {...props} inboxId={output.inboxId} sharedId={id} />;
}

function RequestedMessage({ inboxId, ...props }: ChatMessageProps & { inboxId: string; sharedId: string }) {
  const status = useMessageReceipt(inboxId, props.sharedId);
  return <ChatMessage {...props} status={status} />;
}

interface ChatMessageProps extends Omit<IncomingProps, "viaChat"> {
  id?: string;
  sharedId?: string | undefined;
  title: string;
  call?: Part;
  status?: keyof typeof LABEL;
}

type RouteProps = ChatMessageProps & { markId: string | undefined; open: boolean; toggle: () => void };

/** Local links use the tab name. Only shared links need a cloud lookup. */
function MessageRoute(props: RouteProps) {
  if (props.sharedId) return <SharedRoute {...props} sharedId={props.sharedId} />;
  if (props.id) return <LocalRoute {...props} />;
  return <RouteLabel {...props} />;
}

function LocalRoute(props: RouteProps) {
  const state = useAppState();
  const local = state?.threads.find((thread) => thread.id === props.id);
  if (!local || !state) return <RouteLabel {...props} />;
  const title = tabNameOf(state, local.id) ?? (props.title || local.title);
  return <RouteLabel {...props} title={title} chat={local.id} />;
}

function SharedRoute(props: RouteProps & { sharedId: string }) {
  const shared = useSharedChat(props.sharedId);
  return <RouteLabel {...props} {...shared} />;
}

/** The disclosure and chat link are separate controls. Only the disclosure extends to the edges of the row. */
function RouteLabel(props: RouteProps & { chat?: WindowEventMap["void:open-chat"]["detail"] }) {
  const { sender, title, chat, status, text, markId, open, toggle } = props;
  const name = sender ? title : title || "another chat";
  const labelId = useId();
  const link = status !== "waiting" && chat;
  const label = (
    <>
      {status ? LABEL[status] : "Received a message from"}
      {sender && <> <bdi>{sender}</bdi>’s agent</>}
      {status !== "waiting" && !link && name && <> <bdi>{name}</bdi></>}
    </>
  );
  return (
    <span className="chat-message-route" id={labelId} aria-live={status ? "polite" : undefined}>
      {text ? (
        <Tip cut label={sender ? label : <bdi>{name}</bdi>}>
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
    <div className={clsx("chat-message", status ? "outgoing" : "incoming", mark && "spec-message")} data-status={status}>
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
      {(more || !hideCopy) && (
        <div className="chat-message-actions">
          {more}
          {!hideCopy && <CopyButton className="message-copy" text={text} what="the message" />}
        </div>
      )}
    </div>
  );
}
