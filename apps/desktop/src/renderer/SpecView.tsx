import { isToolUIPart, type UIMessage } from "ai";
import clsx from "clsx";
import { Check, ChevronRight, CirclePause, CircleStop, CornerDownRight, Hourglass, Info, KeyRound, LoaderCircle, MessageCircleQuestion, MessagesSquare, Shapes, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { compactionShown } from "../shared/compacting";
import { callText } from "../shared/spec";
import { logOf, senderLabel, shownState, specOf, type Followup, type Item, type Standing } from "../shared/specState";
import type { UserRequest, Thread } from "../shared/types";
import { Asks, requestAsk, specAsks, waitingAsk } from "./Asks";
import { Markdown } from "./Markdown";
import { MessageSender } from "./MessageText";
import { Tip } from "./Tip";
import { describeCall, inputOf, isTodo, PlanSteps, running, showsToolCall, type OnAnswer, type Part, type Reply } from "./ToolCall";
import { VoidBraille } from "./ui/VoidBraille";
import { UserBubble } from "./UserBubble";
import { Widget } from "./Widget";
import "./SpecView.css";

const none: UserRequest[] = [];
const nobody: ReadonlyMap<string, string> = new Map();

type Shown = ReturnType<typeof shownState>;

/** A message's mark for its state: its icon (none: an orange dot, waiting on the user), what it says, and its class. */
const MARKS: Record<Shown, [LucideIcon | null, string, string]> = {
  awaiting: [null, "Waiting on you", "spec-mark spec-dot"],
  done: [Check, "Done", "spec-mark done"],
  in_progress: [LoaderCircle, "In progress", "spec-mark spin"],
  paused: [CirclePause, "Paused", "spec-mark"],
  revoked: [CircleStop, "Revoked", "spec-mark"],
};

interface SpecViewProps {
  thread: Thread;
  /** As they stream: the reply going is the last. */
  messages: UIMessage[];
  replying: boolean;
  requests: UserRequest[];
  onAnswer: OnAnswer;
  /** A message about an item: an answer to what the agent asked about it. */
  onSend: Reply;
  /** Someone else's task: nothing to answer. */
  readOnly?: boolean;
  /** The agents it set working that are at work, named as they show (taskTabs.ts agentsAtWork): what it handed them is theirs. */
  working?: ReadonlyMap<string, string>;
}

/**
 * Spec mode (docs/design.md, A spec's messages): the chat as what the user asked for, each message with its followups folded
 * under it (what the agent put to them about it, and what they said back), and what it asks about it (Asks); then what it asks
 * that names no message.
 */
export function SpecView({ thread, messages, replying, requests, onAnswer, onSend, readOnly = false, working = nobody }: SpecViewProps) {
  // The reply going, or one just ended until the chat as saved has it: else what it did would drop out of the items for a moment.
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const items = useMemo(() => specOf(log, replying), [log, replying]);
  const senders = useMemo(() => new Map(log.filter((m) => m.role === "user").map((m) => [m.id, senderLabel(m, readOnly)])), [log, readOnly]);
  const standing = useMemo(() => ({ replying, working }), [replying, working]);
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
  return (
    <div className="spec-view">
      {items.map((item) => (
        <SpecItem key={item.key} item={item} senders={senders} standing={standing} requests={byItem.get(item.id) ?? none} calls={calls} readOnly={readOnly} onAnswer={onAnswer} onSend={onSend} />
      ))}
      {after.length > 0 && <Asks asks={after} />}
    </div>
  );
}

interface SpecItemProps extends Pick<SpecViewProps, "onAnswer" | "onSend"> {
  item: Item;
  senders: ReadonlyMap<string, string | undefined>;
  /** How its chat stands: a reply going, its agents at work (shownState), those named as they show. */
  standing: Standing & { working: ReadonlyMap<string, string> };
  /** What the agent's reply waits for about it (a secret). */
  requests: UserRequest[];
  calls: ReadonlyMap<string, Part>;
  readOnly: boolean;
}

/** A message, as the user sent it, its state at its left; under it, its followups (what the agent put to them about it and what they said back), folded; then what it asks of them about it. */
function SpecItem({ item, senders, standing, requests, calls, readOnly, onAnswer, onSend }: SpecItemProps) {
  // An answer about it: "[text n] …"; with no number (from before every message was numbered), "[response] …".
  const send: Reply = (text) => onSend(callText(item.id !== null ? { name: "text", id: item.id, text } : { name: "reply", text }));
  const asks = readOnly ? [] : [...specAsks(item, send), ...requests.map((request) => requestAsk(request, calls.get(request.id), onAnswer))];
  // Someone else's: what it asks, among them as their lines (nothing to answer).
  const followups = readOnly ? [...item.followups, ...item.awaiting] : item.followups;
  return (
    // Its number and state as read from the chat, for checks: its number doesn't show, its state as its mark does (shownState:
    // one with an agent at work, in progress).
    <div className="spec-item" data-item={item.id ?? undefined} data-state={item.state}>
      <UserBubble id={item.key} sender={senders.get(item.key)} title={null} text={item.text} files={item.files} row="spec-message" before={<Mark shown={shownState(item, standing, requests.length > 0)} agent={item.agent === null ? undefined : standing.working.get(item.agent)} />} />
      {followups.length > 0 && <Followups followups={followups} senders={senders} />}
      {asks.length > 0 && <Asks asks={asks} />}
    </div>
  );
}

/**
 * A message's state, under it at its left: an orange dot while what it asked waits on the user, a check once done, else
 * turning while a reply's going or the agent it's handed to (`agent`, named as it shows) works, its tooltip naming it; paused.
 */
function Mark({ shown, agent }: { shown: Shown; agent: string | undefined }) {
  const [Icon, said, className] = MARKS[shown];
  const label = agent !== undefined && shown === "in_progress" ? `${said} with ${agent}` : said;
  const mark = Icon ? <Icon size={14} className={className} role="img" aria-label={label} /> : <span className={className} role="img" aria-label={label} />;
  return label === said ? mark : <Tip label={label}>{mark}</Tip>;
}

/**
 * A message's followups (docs/design.md, A spec's messages): a line saying how many, as a run of tool calls' is, that opens to
 * them along a thin rule, a line each. Closed at first, and there all the same, laid out though they take no room: a visual's
 * measured before it's shown, so they open whole, at once.
 */
function Followups({ followups, senders }: { followups: Followup[]; senders: SpecItemProps["senders"] }) {
  const [open, setOpen] = useState(false);
  const lines = linesOf(followups);
  return (
    <div className="spec-followups" data-state={open ? "open" : "closed"}>
      <button type="button" className="tool-call-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <MessagesSquare size={13} />
        <span className="tool-call-title">{lines.length === 1 ? "1 followup" : `${lines.length} followups`}</span>
        <ChevronRight size={12} className="tool-call-chevron" />
      </button>
      <div className="spec-followups-body" inert={!open}>
        <div className="spec-followups-list">
          {lines.map(({ key, icon: Icon, body, theirs, message }) => {
            const sender = message && senders.get(message);
            return (
              <div key={key} className={clsx("spec-followup", theirs && "theirs")}>
                {sender ? <MessageSender name={sender} /> : <Icon size={13} />}
                <div className="spec-followup-body">{body}</div>
              </div>
            );
          })}
        </div>
      </div>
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
    // Answered together, as the questions' card sends them: a line each, in their order.
    const next = followups[i + 1];
    const answers = next?.kind === "reply" ? next.text.split("\n") : [];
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

/** A time taken, as a stopwatch says it: 14s, 11m 14s, 1h 2m. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  if (s < 60) return `${s}s`;
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** How long it's been at it, as a stopwatch says it (`elapsed`), in `className`. Shown from when it began, it ticks each second. */
export function Stopwatch({ since, className = "working-time" }: { since: number | undefined; className?: string }) {
  const [now, setNow] = useState(Date.now);
  // Not known yet (a reply's, till the main process says): from when it showed.
  const [shown] = useState(Date.now);
  const start = since ?? shown;
  // Each second as it turns from its start (the one known now), not from when it showed.
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      timer = window.setTimeout(() => {
        setNow(Date.now());
        tick();
      }, 1000 - ((Date.now() - start) % 1000));
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [start]);
  return <span className={className}>{elapsed(Math.max(0, now - start))}</span>;
}

/** What it's doing: waiting on the user; compacting the chat (its summary being written); the tool it's running, as its line says it; or thinking. */
function doing(going: Part[], requests: UserRequest[], compacting: boolean): string {
  if (going.some((call) => requests.some((r) => r.id === call.toolCallId))) return "Waiting on you";
  if (compacting) return "Compacting";
  const current = going.at(-1);
  return current ? describeCall(current)[1] : "Thinking";
}

/**
 * Under a spec while its agent works (docs/design.md, Working): the plan it keeps for this reply; the Braille cube, what it's
 * doing and for how long. What else is running (its agents, background agents, commands) is over the input box (Running).
 */
export function Working({ replying, reply, since, requests }: { replying: boolean; reply: UIMessage | undefined; since: number | undefined; requests: UserRequest[] }) {
  const calls = reply?.parts.filter(isToolUIPart) ?? [];
  const going = calls.filter((part) => running(part) && showsToolCall(part));
  const last = reply?.parts.at(-1);
  const compacting = last?.type === "data-compaction" && compactionShown(last.data) === "compacting";
  const plan = [...calls].reverse().find(isTodo);
  if (!replying) return null;
  return (
    <div className="working">
      {plan && <PlanSteps part={plan} />}
      <p className="working-line">
        <VoidBraille small />
        <span className="working-what">{doing(going, requests, compacting)}</span>
        {/* Till the main process says when the reply started, from when it showed: its 0s there from its first frame. */}
        <Stopwatch since={since} />
      </p>
    </div>
  );
}
