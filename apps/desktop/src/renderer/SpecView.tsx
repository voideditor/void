import { isToolUIPart, type UIMessage } from "ai";
import clsx from "clsx";
import { ArchiveRestore, Check, ChevronDown, CirclePause, CircleStop, CornerDownRight, Hourglass, Info, KeyRound, LoaderCircle } from "lucide-react";
import { MessageCircleQuestion, Pencil, Shapes, Trash2, type LucideIcon } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState, type Dispatch, type MouseEvent, type ReactNode, type SetStateAction } from "react";
import { compactionShown } from "../shared/compacting";
import { callText } from "../shared/spec";
import { logOf, shownState, specOf, type Followup, type Item } from "../shared/specState";
import type { RequestAnswer, Thread, UserRequest } from "../shared/types";
import { Markdown } from "./Markdown";
import { Questions, ReplyField } from "./Requests";
import { Answer, describeCall, inputOf, isRecord, isTodo, PlanSteps, RequestCard, running, ToolCall, type OnAnswer, type Part, type Reply } from "./ToolCall";
import { Tip } from "./Tip";
import { VoidBraille } from "./ui/VoidBraille";
import { Widget } from "./Widget";
import "./SpecView.css";

type Shown = ReturnType<typeof shownState>;

/** An item's line's icon for its state, its label, and its class; waiting on the user, an orange dot. */
const STATES: Record<Shown, [LucideIcon | null, string, string]> = {
  awaiting: [null, "Waiting on you", "spec-state spec-dot"],
  done: [Check, "Done", "spec-state"],
  paused: [CirclePause, "Paused", "spec-state"],
  revoked: [CircleStop, "Revoked", "spec-state"],
  in_progress: [LoaderCircle, "In progress", "spec-state spin"],
};
const none: UserRequest[] = [];

interface SpecViewProps {
  thread: Thread;
  /** As they stream: the reply going is the last. */
  messages: UIMessage[];
  replying: boolean;
  requests: UserRequest[];
  onAnswer: OnAnswer;
  /** An action on an item, or a reply to one. */
  onSend: Reply;
  /** Someone else's task: nothing to mark, revoke or reply to. */
  readOnly?: boolean;
}

/** Spec mode: the chat as what the user asked for, an item a line, with what's become of each; then what waits on them that's about no item. */
export function SpecView({ thread, messages, replying, requests, onAnswer, onSend, readOnly = false }: SpecViewProps) {
  // The reply going, or one just ended until the chat as saved has it: else what it did would drop out of the items for a moment.
  const last = messages.at(-1);
  const live = last?.role === "assistant" ? last : null;
  const log = useMemo(() => logOf(thread, live), [thread, live]);
  const items = useMemo(() => specOf(log, replying), [log, replying]);
  const calls = useMemo(() => new Map(log.flatMap((m) => m.parts.filter(isToolUIPart)).map((part) => [part.toolCallId, part])), [log]);
  // What the agent asks of them goes under the item its call names; the rest (commands to allow, which name none), under the items.
  const [asks, rest] = useMemo(() => {
    const ids = new Set(items.map((item) => item.id));
    const asks = new Map<number | null, UserRequest[]>();
    const rest: UserRequest[] = [];
    for (const request of requests) {
      const call = calls.get(request.id);
      const id = call && request.kind !== "approval" ? inputOf(call).id : null;
      if (typeof id === "number" && ids.has(id)) asks.set(id, [...(asks.get(id) ?? []), request]);
      else rest.push(request);
    }
    return [asks, rest] as const;
  }, [items, calls, requests]);
  // From before every message was numbered: the newest with no number, which "[response] …" is about.
  const unnumbered = items.filter((item) => item.id === null).at(-1)?.key;
  return (
    <div className="spec-view">
      <ol className="spec">
        {items.map((item) => {
          const repliable = !readOnly && (item.id !== null || item.key === unnumbered);
          return <SpecRow key={item.key} item={item} replying={replying} asks={asks.get(item.id) ?? none} repliable={repliable} readOnly={readOnly} onAnswer={onAnswer} onSend={onSend} />;
        })}
      </ol>
      {rest.map((request) => {
        const call = calls.get(request.id);
        return call ? <ToolCall key={request.id} part={call} request={request} onAnswer={onAnswer} /> : <RequestCard key={request.id} request={request} onAnswer={onAnswer} />;
      })}
    </div>
  );
}

/** An item's words with no more than one line break in a row: the rest of each run stays in, unseen, so a copy has every break. */
const oneBreak = (text: string): ReactNode =>
  text.split(/(\n(?:[ \t]*\n)+)/).map((part, i) => (i % 2 === 0 ? part : <Fragment key={i}>{"\n"}<span className="spec-breaks">{part.slice(1)}</span></Fragment>));

/** How far a press on an item's line moves, in pixels, before it's a drag (selecting some of its words) rather than a click. */
const DRAG = 4;

type Act = (name: "done" | "revoke" | "unrevoke") => void;

interface SpecRowProps extends Pick<SpecViewProps, "replying" | "onAnswer" | "onSend"> {
  item: Item;
  /** A secret the agent's reply waits for about it. */
  asks: UserRequest[];
  repliable: boolean;
  readOnly: boolean;
}

/** An item's line, which opens to all its words and its followups (what was put to them about it, and what they said); under it, what waits on them. */
function SpecRow({ item, replying, asks, repliable, readOnly, onAnswer, onSend }: SpecRowProps) {
  const [open, setOpen] = useState(false);
  const [replyOpen, setReplyOpen] = useState(false);
  const { id, state } = item;
  const shown = shownState(item, replying, asks.length > 0);
  const close = () => {
    setOpen(false);
    setReplyOpen(false);
  };
  // Done, it closes: its words to a line, its followups and its bar to reply on gone.
  const [wasDone, setWasDone] = useState(state === "done");
  if (wasDone !== (state === "done")) {
    setWasDone(state === "done");
    if (state === "done") close();
  }
  // More about it: "[text n] …"; with no number, "[response] …". Not a revoked one's: it takes no replies until it's taken back.
  const send = repliable && state !== "revoked" ? (text: string) => onSend(callText(id !== null ? { name: "text", id, text } : { name: "reply", text })) : undefined;
  const act: Act | undefined = id === null || readOnly ? undefined : (name) => void onSend(callText({ name, id })).catch(() => {});
  // Marked done, from its buttons or from under what it told them: it closes as it's pressed, its followups too, though it was
  // done already (the agent marked it so, and only what it told them waited).
  const done = act && (() => {
    close();
    act("done");
  });
  return (
    <li className="spec-item" data-state={state}>
      <ItemLine item={item} shown={shown} open={open} onOpen={setOpen}>
        <ItemButtons state={state} paused={shown === "paused"} act={act} onReply={send && (() => setReplyOpen(true))} />
      </ItemLine>
      {/* Shown while it's open; closed, there but taking no room. */}
      {item.followups.length > 0 && (
        <div className={clsx("spec-followups", open && "open")} inert={!open}>
          <div className="spec-followups-list">{item.followups.map((followup) => <Past key={followup.key} followup={followup} />)}</div>
        </div>
      )}
      {item.awaiting.map((followup) => <Awaiting key={followup.key} followup={followup} onSend={send} onDone={done} />)}
      {/* A secret its reply waits for; replied to instead, the reply goes first, so the agent has it as it goes on. */}
      {asks.map((request) => <div key={request.id} className="spec-request"><Answer request={request} onAnswer={onAnswer} onReply={send} /></div>)}
      {send && replyOpen && <ReplyBar onSend={send} onClose={() => setReplyOpen(false)} />}
    </li>
  );
}

/** An item's line: its number, its state as shown, its words, its buttons (`children`) and a chevron. */
function ItemLine({ item, shown, open, onOpen, children }: { item: Item; shown: Shown; open: boolean; onOpen: Dispatch<SetStateAction<boolean>>; children: ReactNode }) {
  // Where the press a click ends began, and whether some of the item was selected then (the press itself clears it).
  const pressed = useRef({ x: 0, y: 0, selected: false });
  // A click on its line opens or closes its words; a drag across them (selecting some), or a click while some are selected,
  // only opens them, so what's selected stays put. Not a click on its buttons, or in its menu (whose clicks come here too).
  const toggle = (event: MouseEvent<HTMLDivElement>) => {
    const { target } = event;
    if (!(target instanceof Element) || !event.currentTarget.contains(target) || target.closest(".spec-buttons")) return;
    const { x, y, selected } = pressed.current;
    const dragged = Math.hypot(event.clientX - x, event.clientY - y) >= DRAG;
    if (selected && !dragged) getSelection()?.removeAllRanges();
    onOpen((was) => !was || dragged || selected);
  };
  const press = (event: MouseEvent<HTMLDivElement>) => {
    const selection = getSelection();
    const li = event.currentTarget.closest(".spec-item");
    pressed.current = { x: event.clientX, y: event.clientY, selected: !!selection && !selection.isCollapsed && !!li && selection.containsNode(li, true) };
  };
  const [Icon, label, className] = STATES[shown];
  return (
    <div className="spec-line" onMouseDown={press} onClick={toggle}>
      {/* With no number, it keeps the number's room, so its state and words line up with the others'. */}
      <span className="spec-id">{item.id}</span>
      {Icon ? <Icon size={14} className={className} role="img" aria-label={label} /> : <span className={className} role="img" aria-label={label} />}
      <div
        className={clsx("spec-text", open && "expanded")}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          onOpen(!open);
        }}
      >
        {oneBreak(item.text)}
      </div>
      <span className="spec-buttons">{children}</span>
      <ChevronDown size={12} className={clsx("spec-chevron", open && "open")} aria-hidden />
    </div>
  );
}

/** Mark as done (till it's done or revoked, and not while it's paused) and Revoke, or Unrevoke, where it can be acted on; Reply, where it can be replied to. */
function ItemButtons({ state, paused, act, onReply }: { state: Item["state"]; paused: boolean; act: Act | undefined; onReply: (() => void) | undefined }) {
  const revoked = state === "revoked";
  return (
    <>
      {act && state !== "done" && !revoked && !paused && <ItemButton label="Mark as done" icon={Check} onClick={() => act("done")} />}
      {act && <ItemButton label={revoked ? "Unrevoke" : "Revoke"} icon={revoked ? ArchiveRestore : Trash2} onClick={() => act(revoked ? "unrevoke" : "revoke")} />}
      {onReply && <ItemButton label="Reply" icon={Pencil} onClick={onReply} />}
    </>
  );
}

function ItemButton({ label, icon: Icon, onClick }: { label: string; icon: LucideIcon; onClick: () => void }) {
  return (
    <Tip label={label}>
      {/* Only a first click counts: a double click's second would land on what takes this one's place. */}
      <button type="button" className="row-button" aria-label={label} onClick={(e) => e.detail <= 1 && onClick()}>
        <Icon size={14} />
      </button>
    </Tip>
  );
}

/** A past followup's icon and words. */
function pastLine(f: Exclude<Followup, { kind: "visual" }>): [LucideIcon, string] {
  switch (f.kind) {
    case "options":
      return [MessageCircleQuestion, f.questions.map((q) => q.question).join("\n\n")];
    case "ask":
      return [Hourglass, f.message ? `**${f.what}**\n\n${f.message}` : f.what];
    case "secret":
      return [KeyRound, `Asked for ${f.name}`];
    case "note":
      return [Info, f.text];
    case "reply":
      return [CornerDownRight, f.text];
  }
}

/** One of an item's followups, as it went: what the agent told them or drew, asked them or asked for, or what they said. */
function Past({ followup: f }: { followup: Followup }) {
  if (f.kind === "visual") return <div className="spec-past visual"><Shapes size={13} className="spec-past-icon" /><Widget html={f.html} /></div>;
  const [Icon, text] = pastLine(f);
  return <div className={clsx("spec-past", f.kind === "reply" && "theirs")}><Icon size={13} className="spec-past-icon" /><Markdown text={text} /></div>;
}

/**
 * What waits on the user about an item: what the agent told them or drew, with Mark as done and a line to reply on under it;
 * its questions, on a card; what it needs from them, in a few words then in full, on a card with a line to reply on.
 */
function Awaiting({ followup: f, onSend, onDone }: { followup: Followup; onSend: Reply | undefined; onDone: (() => void) | undefined }) {
  const bar = onSend && <ReplyBar onSend={onSend} onDone={onDone} />;
  if (f.kind === "note") return <><div className="spec-told"><Info size={13} className="spec-told-icon" /><Markdown text={f.text} /></div>{bar}</>;
  if (f.kind === "visual") return <><div className="spec-visual"><Widget html={f.html} /></div>{bar}</>;
  if (f.kind === "options") {
    const answer = (value: RequestAnswer) => void onSend?.(isRecord(value) ? Object.entries(value).map(([q, a]) => `${q} ${a}`).join("\n") : "Skipped.").catch(() => {});
    return <div className="spec-ask"><Questions questions={f.questions} onAnswer={answer} /></div>;
  }
  if (f.kind !== "ask") return null;
  return (
    <div className="spec-waiting">
      <div className="questions">
        <div className="question">
          <div className="question-text">
            <span className={clsx(f.message && "question-header", "spec-waiting-what")}>{f.what}</span>
            {f.message && <Markdown text={f.message} />}
          </div>
          {onSend && <ReplyField onSend={onSend} />}
        </div>
      </div>
    </div>
  );
}

/** A bar to reply on about an item; under what the agent told them, Mark as done at its left. Opened by Reply, it closes once sent, on Escape, or left empty. */
function ReplyBar({ onSend, onDone, onClose }: { onSend: Reply; onDone?: (() => void) | undefined; onClose?: () => void }) {
  return (
    <div className="spec-reply">
      {onDone && <button type="button" className="button spec-mark-done" onClick={onDone}>Mark as done</button>}
      <ReplyField onSend={(text) => onSend(text).then(() => onClose?.())} autoFocus={!!onClose} onCancel={onClose} />
    </div>
  );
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
  const going = calls.filter(running);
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
