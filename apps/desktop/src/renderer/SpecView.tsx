import { isToolUIPart, type UIMessage } from "ai";
import clsx from "clsx";
import { Check, CirclePause, CircleStop, CornerDownRight, Hourglass, Info, KeyRound, LoaderCircle, MessageCircleQuestion, Shapes, TriangleAlert, type LucideIcon } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { callText } from "../shared/spec";
import { logOf, shownState, specOf, type Followup, type Item, type Standing } from "../shared/specState";
import type { UserRequest, Thread } from "../shared/types";
import { Asks, requestAsk, specAsks, waitingAsk } from "./Asks";
import { IncomingMessage, messageAuthor } from "./ChatMessage";
import { Markdown } from "./Markdown";
import { MessageSender } from "./MessageText";
import { Tip } from "./Tip";
import { inputOf, isTodo, PlanSteps, type OnAnswer, type Part, type Reply } from "./ToolCall";
import { UserBubble } from "./UserBubble";
import { Widget } from "./Widget";
import "./SpecView.css";

const none: UserRequest[] = [];
const nobody: ReadonlyMap<string, string> = new Map();

type Shown = ReturnType<typeof shownState> | "interrupted";

/** A message's mark for its state: its icon (none: an orange dot, waiting on the user), what it says, and its class. */
const MARKS: Record<Shown, [LucideIcon | null, string, string]> = {
  awaiting: [null, "Waiting on you", "spec-mark spec-dot"],
  done: [Check, "Done", "spec-mark done"],
  in_progress: [LoaderCircle, "In progress", "spec-mark spin"],
  paused: [CirclePause, "Paused", "spec-mark"],
  interrupted: [TriangleAlert, "Interrupted", "spec-mark interrupted-icon"],
  revoked: [CircleStop, "Revoked", "spec-mark"],
};

interface SpecViewProps {
  thread: Thread;
  /** As they stream: the reply going is the last. */
  messages: UIMessage[];
  replying: boolean;
  requests: UserRequest[];
  waiting?: boolean;
  onAnswer: OnAnswer;
  /** A message about an item: an answer to what the agent asked about it. */
  onSend: Reply;
  /** Someone else's task: nothing to answer. */
  readOnly?: boolean;
  /** The agents it set working that are at work, named as they show (taskTabs.ts agentsAtWork): what it handed them is theirs. */
  working?: ReadonlyMap<string, string>;
}

/**
 * Spec mode (docs/design.md, A spec's messages): the chat as what the user asked for, each message with its followups
 * under it (what the agent put to them about it, and what they said back), and what it asks about it (Asks); then what it asks
 * that names no message.
 */
export function SpecView({ thread, messages, replying, requests, waiting = false, onAnswer, onSend, readOnly = false, working = nobody }: SpecViewProps) {
  // The reply going, or one just ended until the chat as saved has it: else what it did would drop out of the items for a moment.
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const items = useMemo(() => specOf(log, replying), [log, replying]);
  const senders = useMemo(() => new Map(log.filter((m) => m.role === "user").map((m) => [m.id, messageAuthor(m, readOnly)])), [log, readOnly]);
  const standing = useMemo(() => ({ replying, working, interrupted: thread.stopped?.by === "quit" }), [replying, working, thread.stopped]);
  const calls = useMemo(() => new Map(log.flatMap((m) => m.parts.filter(isToolUIPart)).map((part) => [part.toolCallId, part])), [log]);
  // What the agent asks for under the item its call names (a secret); the rest (commands to allow, a chat's questions), after them all.
  const [byItem, rest] = useMemo(() => {
    const ids = new Set(items.map((item) => item.id));
    const byItem = new Map<number | null, UserRequest[]>();
    const rest: UserRequest[] = [];
    for (const request of requests) {
      const call = calls.get(request.id);
      const id = call && request.kind !== "approval" ? inputOf(call).id : null;
      if (typeof id === "number" && ids.has(id)) byItem.set(id, [...(byItem.get(id) ?? []), request]);
      else rest.push(request);
    }
    return [byItem, rest] as const;
  }, [items, calls, requests]);
  // After the last message: what names none, and what a chat's last reply ended waiting for (the input box answers it), unless
  // an item has it (an earlier version's, with no number).
  const after = readOnly ? [] : [...rest.map((request) => requestAsk(request, calls.get(request.id), onAnswer)), ...waitingAsk(log, replying, items)];
  const plan = replying && !readOnly ? live?.parts.filter(isToolUIPart).reverse().find(isTodo) : undefined;
  return (
    <div className="spec-view">
      {items.map((item) => (
        <SpecItem key={item.key} item={item} senders={senders} standing={standing} requests={byItem.get(item.id) ?? none} calls={calls} readOnly={readOnly} onAnswer={onAnswer} onSend={onSend} />
      ))}
      {after.length > 0 && <Asks asks={after} />}
      {plan && <PlanSteps part={plan} waiting={waiting} />}
    </div>
  );
}

interface SpecItemProps extends Pick<SpecViewProps, "onAnswer" | "onSend"> {
  item: Item;
  senders: ReadonlyMap<string, ReturnType<typeof messageAuthor>>;
  /** How its chat stands: a reply going, its agents at work (shownState), those named as they show. */
  standing: Standing & { working: ReadonlyMap<string, string>; interrupted: boolean };
  /** What the agent's reply waits for about it (a secret). */
  requests: UserRequest[];
  calls: ReadonlyMap<string, Part>;
  readOnly: boolean;
}

/** A message, as the user sent it, its state at its left; under it, its followups (what the agent put to them about it and what they said back), then what it asks of them about it. */
function SpecItem({ item, senders, standing, requests, calls, readOnly, onAnswer, onSend }: SpecItemProps) {
  // An answer about it: "[text n] …"; with no number (from before every message was numbered), "[response] …".
  const send: Reply = (text) => onSend(callText(item.id !== null ? { name: "text", id: item.id, text } : { name: "reply", text }));
  const asks = readOnly ? [] : [...specAsks(item, send), ...requests.map((request) => requestAsk(request, calls.get(request.id), onAnswer))];
  // Someone else's: what it asks, among them as their lines (nothing to answer).
  const followups = readOnly ? [...item.followups, ...item.awaiting] : item.followups;
  const state = shownState(item, standing, requests.length > 0);
  const shown = state === "paused" && standing.interrupted ? "interrupted" : state;
  const author = senders.get(item.key);
  const mark = <Mark shown={shown} agent={item.agent === null ? undefined : standing.working.get(item.agent)} />;
  return (
    // Its number and state as read from the chat, for checks: its number doesn't show, its state as its mark does (shownState:
    // one with an agent at work, in progress).
    <div className="spec-item" data-item={item.id ?? undefined} data-state={item.state}>
      {author?.viaChat ? (
        <IncomingMessage viaChat={author.viaChat} sender={author.sender} text={item.text} mark={mark} />
      ) : (
        <UserBubble id={item.key} sender={author?.sender} title={null} text={item.text} files={item.files} row="message-row spec-message" before={mark} />
      )}
      {followups.length > 0 && <Followups followups={followups} senders={senders} />}
      {asks.length > 0 && <Asks asks={asks} />}
    </div>
  );
}

/**
 * A message's state, to its left: an orange dot while what it asked waits on the user, a check once done, else
 * turning while a reply's going or the agent it's handed to (`agent`, named as it shows) works, its tooltip naming it; paused.
 */
function Mark({ shown, agent }: { shown: Shown; agent: string | undefined }) {
  const [Icon, said, className] = MARKS[shown];
  const label = agent !== undefined && shown === "in_progress" ? `${said} with ${agent}` : said;
  const mark = Icon ? <Icon size={14} className={className} role="img" aria-label={label} /> : <span className={className} role="img" aria-label={label} />;
  return label === said ? mark : <Tip label={label}>{mark}</Tip>;
}

/** Followups stay visible under the message they belong to, in the order they went. */
function Followups({ followups, senders }: { followups: Followup[]; senders: SpecItemProps["senders"] }) {
  return (
    <div className="spec-followups">
      {linesOf(followups).map(({ key, icon: Icon, body, theirs, message }) => {
        const sender = message && senders.get(message)?.sender;
        return (
          <div key={key} className={clsx("spec-followup", theirs && "theirs")}>
            {sender ? <MessageSender name={sender} /> : <Icon size={13} />}
            <div className="spec-followup-body">{body}</div>
          </div>
        );
      })}
    </div>
  );
}

/** A followup's line: its icon, what it says, and whether it's the user's. */
type Line = { key: string; icon: LucideIcon; body: ReactNode; theirs?: boolean; message?: string };

/** Its followups as lines, in the order they went: each question its own, and the user's answers to questions asked together each under its own. */
function linesOf(followups: Followup[]): Line[] {
  const lines: Line[] = [];
  let answered: Followup | undefined;
  for (const [i, f] of followups.entries()) {
    if (f === answered) continue;
    if (f.kind !== "options") {
      lines.push(lineOf(f));
      continue;
    }
    // The card keeps multiline answers together. Older replies may have just one line per question.
    const next = followups[i + 1];
    const answers = next?.kind === "reply" ? next.answers ?? next.text.split("\n") : [];
    const each = f.questions.length > 1 && answers.length === f.questions.length;
    if (each) answered = next;
    for (const [n, q] of f.questions.entries()) {
      lines.push({ key: `${f.key}:${n}`, icon: MessageCircleQuestion, body: q.question });
      if (each && next) lines.push({ key: `${next.key}:${n}`, message: next.key, icon: CornerDownRight, body: answers[n], theirs: true });
    }
  }
  return lines;
}

/** What the agent told them, drew, asked them or asked for (answered, or someone else's to answer), or what they said back, under what it answers. */
function lineOf(f: Exclude<Followup, { kind: "options" }>): Line {
  switch (f.kind) {
    case "note":
      return { key: f.key, icon: Info, body: <Markdown text={f.text} /> };
    case "visual":
      return { key: f.key, icon: Shapes, body: <Widget html={f.html} /> };
    case "ask":
      return { key: f.key, icon: Hourglass, body: <>{f.what}{f.message && <Markdown text={f.message} />}</> };
    case "secret":
      return { key: f.key, icon: KeyRound, body: `Asked for ${f.name}` };
    case "reply":
      return { key: f.key, message: f.key, icon: CornerDownRight, body: f.text, theirs: true };
  }
}
