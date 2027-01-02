import type { UIMessage } from "ai";
import clsx from "clsx";
import { use, useContext, useEffect, useId, useState } from "react";
import { senderLabel } from "../shared/messages";
import { saidNo } from "../shared/saidNo";
import type { Message, MessagePermission } from "../shared/types";
import { AskFoot, AskHead } from "./AskPager";
import { api } from "./api";
import { ChatButton, ChatOf, CopyButton, useAway } from "./Markdown";
import { useMessageReceipt } from "./messageReceipts";
import { MessageSender, useMessageFold } from "./MessageText";
import { useAppState } from "./queries";
import { MenuOn } from "./RightClickMenu";
import { useSharedChat } from "./sharedChatLink";
import { Tip } from "./Tip";
import { AnsweredAsks, CallState, inputOf, isRecord, menuOf, PendingRequests, running, type Part } from "./ToolCall";
import { str } from "./ToolOutput";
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
  /** Show the pending request before the recipient decides, not a later copy in the transcript. */
  defaultOpen?: boolean;
  /** Permission cards and pending outbox rows have their own actions below the message. */
  hideCopy?: boolean;
}

/** The recipient, from a queued steer or request through to the saved transcript. */
export function IncomingMessage({ viaChat, sender, ...props }: IncomingProps) {
  if (viaChat !== true && "id" in viaChat) return <ChatMessage {...props} {...viaChat} />;
  const sharedId = viaChat === true ? undefined : viaChat.sharedId;
  return <ChatMessage {...props} sharedId={sharedId} title="" sender={sender ?? "Teammate"} />;
}

/**
 * Your agent asking to message a teammate's (docs/design.md, Asks), as every ask is: over its box, Needs your permission; in it, the
 * line and its words opened; Reject and Approve in its last row, Approve last, filled. Only the checked request provides these
 * controls. The tool input is never an authorization.
 */
export function SendMessage({ request, answer }: { request: MessagePermission; answer: (send: boolean) => void }) {
  const { chatId, by, title, text, replaces } = request;
  // A teammate's chat by its shared id and its owner; one of the user's own by its id, linked as a sent message's is.
  const destination = by ? { sharedId: chatId, sender: by } : { id: chatId };
  return (
    <div className="asks-shown chat-request pending-request" tabIndex={-1} role="group" aria-label={`${replaces === undefined ? "Send" : "Replace"} message to ${by ? `${by}’s agent ` : ""}${title}`}>
      <AskHead what="Needs your permission" />
      <div className="asks-box">
        {/* Over what scrolls, so it's in sight however long the new words are. */}
        {replaces !== undefined && <Tip cut label={<bdi>{replaces.slice(0, 600)}</bdi>}><p className="asks-about">Waiting now: “{replaces}”</p></Tip>}
        <div className="asks-body">
          <ChatMessage {...destination} title={title} text={text} status={replaces === undefined ? "confirm" : "replace"} defaultOpen hideCopy />
        </div>
        <AskFoot>
          <button type="button" className="button" onClick={() => answer(false)}>Reject</button>
          <button type="button" className="button primary" onClick={() => answer(true)}>Approve</button>
        </AskFoot>
      </div>
    </div>
  );
}

const sendHeadline = "Send a message to";
const LABEL = {
  confirm: sendHeadline, replace: "Replace the waiting message to", requested: `Requested · ${sendHeadline}`,
  sending: "Sending a message to", waiting: "Waiting for you", sent: "Sent a message to", queued: "Queued a message for",
  declined: "Declined ·", revoked: "Revoked ·", failed: "Couldn’t send a message to", unknown: "Delivery unconfirmed ·",
  unsent: "Not sent ·", stopped: "Stopped sending a message to",
};

const ENDED = ["sent", "queued", "requested", "declined"] as const;

/** Declined only where someone said no. Stopped, with nothing on whether it left: till its chat's saved as it was, an earlier version's, or one a quit cut off. */
function endedBy(error: string): "failed" | "stopped" | "declined" {
  const no = saidNo(error);
  if (no === null) return "failed";
  return no === "Stopped" ? "stopped" : "declined";
}

/** A completed tool call need not mean a sent message. Only the actual result can say that. */
function statusOf(part: Part, status: unknown, waiting: boolean): keyof typeof LABEL {
  if (waiting || part.state === "approval-requested") return "waiting";
  if (running(part) || (part.state === "output-available" && part.preliminary)) return "sending";
  if (part.state === "approval-responded") return part.approval.approved ? "sending" : "declined";
  if (part.state === "output-denied") return "declined";
  if (part.state === "output-error") return endedBy(part.errorText);
  return ENDED.find((known) => known === status) ?? (status === "not-sent" ? "unsent" : "unknown");
}

/** Whose chat it's to: as its result says, else as it was asked (`id`, an earlier version's message_chat), once that's all written. */
function recipient(part: Part, input: Record<string, unknown>, output: Record<string, unknown>): string {
  if (part.state === "input-streaming") return "";
  const target = output.id ?? input.to ?? input.id;
  return typeof target === "string" ? target : "";
}

/** Whether what becomes of it is still to come: asked of a teammate; or, its ID known, queued for another of the user's own computers. */
const followed = (status: keyof typeof LABEL, inboxId: unknown) => status === "requested" || (status === "queued" && typeof inboxId === "string");

export function OutgoingMessage({ part }: { part: Part }) {
  const input = inputOf(part);
  const output = part.state === "output-available" && isRecord(part.output) ? part.output : {};
  const request = running(part) && use(PendingRequests).find((r) => r.id === part.toolCallId);
  // Allowed after a quit, its reply to go on once the rest it asked is answered: to be sent then, whose chat it's to as its card
  // had it, as a call allowed reads what it'll do (AnsweredAsks).
  const { kept, allowed } = useKept(part);
  if (request && request.kind === "message") return null;
  const status = kept ? keptStatus(allowed) : statusOf(part, output.status, !!request);
  const { id, destination } = destinationOf(part, { input, output }, allowed);
  const props = { ...destination, text: str(input.message), call: part };
  const unsure = output.status === "unconfirmed";
  const follows = unsure || followed(status, output.inboxId);
  const inboxId = follows && id && typeof output.inboxId === "string" ? output.inboxId : null;
  // Older sends lack a receipt. Two messages with identical text can have opposite decisions.
  return <FollowedMessage {...props} status={follows && !inboxId ? "unknown" : status} inboxId={inboxId} chatId={id} unsure={unsure} />;
}

/** What a quit left this call asking, answered, its reply to go on once the rest is (AnsweredAsks): and a message allowed then, which. */
function useKept(part: Part): { kept: boolean; allowed: MessagePermission | undefined } {
  const kept = running(part) ? use(AnsweredAsks).get(part.toolCallId) : undefined;
  return { kept: !!kept, allowed: kept?.kind === "message" ? kept : undefined };
}

/** Whose chat a send_message call's to, as its line has it: one allowed after a quit (`allowed`), as its card had it; else its result's, else as it was asked. */
function destinationOf(part: Part, { input, output }: { input: Record<string, unknown>; output: Record<string, unknown> }, allowed: MessagePermission | undefined) {
  const id = allowed?.chatId ?? recipient(part, input, output);
  const title = allowed?.title ?? str(output.title);
  const by = allowed?.by ?? str(output.by);
  return { id, destination: by ? { title, sharedId: id, sender: by } : { title, id } };
}

/** One allowed after a quit, to be sent once the rest is answered: as its card said it, the message it replaces too. */
const keptStatus = (allowed: MessagePermission | undefined): keyof typeof LABEL => (allowed?.replaces === undefined ? "confirm" : "replace");

/** One row all along, so it stays open or folded as what's known of its message changes. */
function FollowedMessage({ inboxId, chatId, unsure, ...props }: ChatMessageProps & { inboxId: string | null; chatId: string; unsure: boolean }) {
  const receipt = useMessageReceipt(inboxId, chatId, unsure);
  const chat = useContext(ChatOf);
  const callId = props.call?.toolCallId;
  useEffect(() => {
    if (unsure && chat && callId) void api.followSent(chat, callId).catch(() => {});
  }, [unsure, chat, callId]);
  if (inboxId === null) return <ChatMessage {...props} />;
  // One to a chat of the user's own, on another computer, isn't asked of anyone: it waits for that computer.
  const waits = !props.sender && (receipt === "requested" || (receipt === "unknown" && !unsure));
  return <ChatMessage {...props} status={waits ? "queued" : receipt} />;
}

interface ChatMessageProps extends Omit<IncomingProps, "viaChat"> {
  id?: string;
  sharedId?: string | undefined;
  title: string;
  call?: Part;
  status?: keyof typeof LABEL;
}

type RouteProps = ChatMessageProps & { open: boolean; toggle: () => void };

/** Local links use the tab name. Only shared links need a cloud lookup. */
function MessageRoute(props: RouteProps) {
  if (props.sharedId) return <SharedRoute {...props} sharedId={props.sharedId} />;
  if (props.id) return <LocalRoute {...props} />;
  return <RouteLabel {...props} />;
}

function LocalRoute(props: RouteProps) {
  const state = useAppState();
  const away = useAway(props.id);
  const local = state?.threads.find((thread) => thread.id === props.id);
  if (!local || !state) return <RouteLabel {...props} />;
  const title = props.title || local.title;
  return <RouteLabel {...props} title={title} chat={local.id} away={away} />;
}

function SharedRoute(props: RouteProps & { sharedId: string }) {
  const shared = useSharedChat(props.sharedId);
  return <RouteLabel {...props} {...shared} />;
}

/** Those a chat whose name isn't known here goes without. */
const UNNAMED = new Set(["sending", "failed", "stopped"]);

/**
 * What a header says happened, and the chat's name. On its way, or not sent, one whose name isn't known here goes without, never
 * "another chat": it could be one of its own session's (SentMessage).
 */
function wording({ status, sender, title }: RouteProps): { said: string; name: string } {
  const said = status ? LABEL[status] : "Received a message from";
  if (sender || title) return { said, name: title };
  if (status === "unsent") return { said: "Message not sent", name: "" };
  return status && UNNAMED.has(status) ? { said: said.replace(/ (?:to|·)$/, ""), name: "" } : { said, name: "another chat" };
}

/** The name opens the chat (`away`: where it is, whole, if it's in another task). The rest of the header, through the caret, toggles the message. */
function RouteLabel(props: RouteProps & { chat?: WindowEventMap["void:open-chat"]["detail"]; away?: readonly string[] | null | undefined }) {
  const { sender, chat, away, status, text, open, toggle } = props;
  const { said, name } = wording(props);
  const labelId = useId();
  const link = status !== "waiting" && chat;
  const label = (
    <>
      {said}
      {sender && <> <bdi>{sender}</bdi>’s agent</>}
      {status !== "waiting" && !link && name && <> <bdi>{name}</bdi></>}
    </>
  );
  return (
    <span className="chat-message-route" id={labelId} aria-live={status ? "polite" : undefined}>
      {text ? (
        <Tip cut label={sender ? label : <bdi>{name}</bdi>}>
          <button type="button" className="chat-message-toggle label" aria-labelledby={labelId} aria-expanded={open} onClick={toggle}>
            {label}
          </button>
        </Tip>
      ) : <span className="label">{label}</span>}
      {link && <> <ChatButton chat={link} cut away={away}><bdi>{name}</bdi></ChatButton></>}
    </span>
  );
}

function ChatMessage(props: ChatMessageProps) {
  const { text, sender, defaultOpen, hideCopy = false, call, status } = props;
  const [open, setOpen] = useState(!!defaultOpen);
  const row = (
    <div className={clsx("chat-message", status ? "outgoing" : "incoming")} data-status={status}>
      <div className="chat-message-head">
        {sender && <MessageSender name={sender} />}
        <MessageRoute {...props} open={open} toggle={() => setOpen(!open)} />
        {status && <CallState failed={status === "failed"} busy={status === "sending"} waiting={status === "waiting"} />}
        {text && <Caret open={open} />}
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
