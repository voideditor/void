import type { UIMessage, UIMessageChunk } from "ai";
import type { StopBy } from "../shared/cutOff";
import { awaitsReply } from "../shared/messages";
import { SAID_NO } from "../shared/saidNo";
import type { ModelOption, Thread } from "../shared/types";
import type { Steered } from "./agent/loop";
import { messageOf } from "./cli-agents/types";
import { emit } from "./ipc";
import type { ReplyDraft } from "./replyDrafts";
import type { Store } from "./store";

// The chats' replies (ai.ts): each asked of its page or being made, and how it ended.

/** A chat's reply: asked of the page (its AI SDK Chat calls `reply`), or being made: set up, then streaming (`since`). */
export type Reply = { state: "asked"; model?: string } | Going;
export interface Going extends Steered {
  state: "going";
  /** Going on by itself after a quit (resumeAfterQuit.ts): the only model it may reply with, its own (onItsModel). */
  model?: string;
  controller: AbortController;
  since: number | null;
  message: UIMessage | null;
  draft?: ReplyDraft;
  /** The model it was picked, before it's made: one that can't start is counted by it (analytics.ts). */
  picked?: ModelOption;
  /** Withdrawn before the first answer: discard any late chunks, including cancellation errors. */
  withdrawn?: boolean;
  /** Stopped explicitly: don't restart automatically for a message from another chat. */
  stopped: boolean;
  /** An edit stopped it: its steers wait for the reply the edit asks for. */
  keepSteers: boolean;
  /** Its turn's over, settling (settle): whether another reply follows is being found out. */
  over?: boolean;
  /** Asked for again as it settled (a message sent meanwhile): another follows. */
  more?: boolean;
  /** Stopped for a message the user sent (queues.ts interruptFor): its end sends the message, and the next reply answers it. */
  interrupted?: boolean;
  /** Stopped again by the user's Stop as it ended for their message: the message is kept, and no reply follows (ai.ts settle). */
  halted?: boolean;
  /** Calls it had going were ended as it was stopped (endedAsStopped). */
  cut?: boolean;
  /** What its calls end with if it's stopped now, where that isn't only that they were (agent/context.ts ToolContext). */
  ends?: Map<string, () => unknown>;
  /** It failed: why, in its agent's or provider's words, saved with its chat as it's over (saveFailure). */
  failure?: string | undefined;
  /** The connection was lost as it ended: it goes on by itself once that's back (backOnline.ts). */
  offline?: boolean;
  /** Its calls waiting on the user: an approval, an answer, a key (requests.ts), wherever they're shown. */
  asking?: number;
  /** Its agent's own calls the user allowed after a quit cut them off, made again as it goes on: allowed, once each (keptAsks.ts). */
  allowed?: { tool: string; summary: string; answer: boolean | "always" }[];
}
export const replies = new Map<string, Reply>();

/**
 * The chats a quit cuts off that go on by themselves as the app next starts (resumeAfterQuit.ts): asked for, or replying.
 * Not one stopped or withdrawn (its Stop not yet saved: settling's cut off too), one whose turn's over, nor one waiting on
 * the user: theirs to go on with.
 */
export const resumableOnQuit = (): string[] =>
  [...replies].flatMap(([id, reply]) => (reply.state === "asked" || (!reply.stopped && !reply.withdrawn && !reply.over && !reply.asking) ? [id] : []));

/** Its own model gone as it was to go on by itself: left as the quit left it, Interrupted, for the user's Resume. */
export class NotItsModel extends Error {}

/**
 * As a reply picks its model: one going on by itself after a quit never on another than its own (a cloud one, say, for a local
 * one not up yet), however long it waited to start. The requirement goes with its request: stopped or dropped, it's gone too.
 */
export function onItsModel(reply: Pick<Going, "model">, picked: string | undefined): void {
  if (reply.model && picked !== reply.model) throw new NotItsModel();
}

/** A reply just asked of the page (askPage) that's going on by itself: the only model it may reply with (onItsModel). */
export function askedOn(threadId: string, model: string): void {
  const reply = replies.get(threadId);
  if (reply?.state === "asked") reply.model = model;
}

/** The model a reply asked of the page must have, if it's one going on by itself (askedOn). */
export function modelAsked(threadId: string): string | undefined {
  const reply = replies.get(threadId);
  return reply?.state === "asked" ? reply.model : undefined;
}

/**
 * A reply's call waiting on the user meanwhile (Going.asking), its draft saved with what it asks as it's asked and as it's answered
 * (replyDrafts.ts): a quit, an update's restart or a crash leaves it asking, not cut off (keptAsks.ts).
 */
export async function asking<T>(reply: Going, waiting: Promise<T>): Promise<T> {
  reply.asking = (reply.asking ?? 0) + 1;
  void reply.draft?.flush().catch(() => {});
  try {
    return await waiting;
  } finally {
    reply.asking = (reply.asking ?? 1) - 1;
    void reply.draft?.flush().catch(() => {});
  }
}

/** A steer already taken in didn't start this turn. Don't abort work on an earlier prompt. */
export function withdrawPrompt(reply: Reply, id: string): boolean {
  if (reply.state === "asked") return true;
  if (reply.over || reply.stopped || reply.controller.signal.aborted || (reply.draft && reply.draft.promptId !== id)) return false;
  reply.withdrawn = true;
  return true;
}

/** Whether a reply ended for a Stop (the user's, a parent's, a reset's): stopped, never failed, though it hadn't started yet. */
export const endedByStop = (reply: Going): boolean => reply.stopped && reply.controller.signal.aborted;

/** Ordinary Stop keeps partial output. Withdrawing a prompt instead abandons the turn, even during startup. */
export function checkPrompt(reply: Going) {
  if (reply.withdrawn) reply.controller.signal.throwIfAborted();
}
/** A parent can stop a child's turn. All other Stop actions come from the user. */
export const stopping = new Map<string, StopBy>();

/** Abort a running reply and let it finish saving before an edit can rewind the chat. */
export async function stopGoing(threadId: string, reply: Going | undefined, keepSteers: boolean): Promise<void> {
  if (!reply) return;
  reply.stopped = true;
  reply.keepSteers = keepSteers;
  reply.controller.abort();
  for (let waited = 0; replies.get(threadId) === reply && waited < 30_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
  // Calls it had going ended, Stopped, as saved: a page that stopped reading it (its own Stop) left them going there, so it
  // shows it as saved. An edit's shows the chat as the edit leaves it.
  if ((reply.cut || reply.ends?.size) && !keepSteers) emit("chat:saved", threadId);
}

/** What a call going as the chat's reply is stopped ends with: who stopped it (its parent, or the user), or that the app quit. */
export function stoppedWords(threadId: string): string {
  if (closing) return SAID_NO.quit;
  return stopping.get(threadId) === "parent" ? SAID_NO.stoppedByParent : SAID_NO.stopped;
}

/** What ends a call in a reply's chunks: its result, its failure or refusal, or its input refused (not a preliminary result). */
const endsCall = (chunk: UIMessageChunk) =>
  chunk.type === "tool-output-error" || chunk.type === "tool-output-denied" || chunk.type === "tool-input-error" || (chunk.type === "tool-output-available" && !chunk.preliminary);
/** What ends a step, or the reply: the calls still going end before it. */
const ENDS_STEP: ReadonlySet<UIMessageChunk["type"]> = new Set(["finish-step", "finish", "abort", "error"]);

/**
 * A chat's reply's chunks, each call still going as it's stopped ended there, saying who stopped it (stoppedWords), as its step
 * or the reply ends: kept in the reply, nothing in it turning on (`cut`, if any was). Not as the app quits: a call cut off then
 * is left as it was (replyDrafts.ts).
 */
export function endedAsStopped(chunks: ReadableStream<UIMessageChunk>, reply: Going, threadId: string): ReadableStream<UIMessageChunk> {
  const going = new Set<string>();
  const end = (controller: TransformStreamDefaultController<UIMessageChunk>) => {
    if (!reply.controller.signal.aborted || closing || going.size === 0) return;
    const errorText = stoppedWords(threadId);
    for (const toolCallId of going) {
      const output = reply.ends?.get(toolCallId)?.();
      controller.enqueue(output === undefined ? { type: "tool-output-error", toolCallId, errorText } : { type: "tool-output-available", toolCallId, output });
    }
    going.clear();
    reply.cut = true;
  };
  return chunks.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        if (chunk.type === "tool-input-available") going.add(chunk.toolCallId);
        else if (endsCall(chunk) && "toolCallId" in chunk) going.delete(chunk.toolCallId);
        else if (ENDS_STEP.has(chunk.type)) end(controller);
        controller.enqueue(chunk);
      },
      flush: end,
    }),
  );
}

/** A call that has its result. */
const returned = (part: UIMessage["parts"][number]) => "toolCallId" in part && part.state === "output-available";

/**
 * A reply as its chunks come in, on from the one `resumed`: its message so far, at each chunk. The AI SDK copies the whole
 * message each time, and a long reply's is megabytes, nearly all of it what its tools returned. That never changes, so it's
 * left out of what's copied (its number there instead: a call's ID can come again in a later step) and put back in what's given.
 */
export async function* readReply(chunks: ReadableStream<UIMessageChunk>, resumed?: UIMessage): AsyncGenerator<UIMessage> {
  const { readUIMessageStream } = await import("ai");
  const results: unknown[] = [];
  const leaveOut = <T extends { output: unknown }>(call: T): T => ({ ...call, output: results.push(call.output) - 1 });
  const message = resumed && { ...resumed, parts: resumed.parts.map((part) => (returned(part) ? leaveOut(part) : part)) };
  const stream = chunks.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform: (chunk, controller) => controller.enqueue(chunk.type === "tool-output-available" ? leaveOut(chunk) : chunk),
    }),
  );
  for await (const read of readUIMessageStream({ ...(message && { message }), stream })) {
    yield { ...read, parts: read.parts.map((part) => (returned(part) ? { ...part, output: results[Number(part.output)] } : part)) };
  }
}

/** Whether a reply was cut off, not by a Stop: it failed, or the connection was lost. */
export const wasCut = (reply: Going): boolean => !!reply.offline || reply.failure !== undefined;

/** Forward a reply's chunks and record how its turn ended: `failure`, why it failed, which its chat says once it's over. A thrown stream still has a partial reply to save. */
export async function forward(chunks: ReadableStream<UIMessageChunk>, send: (chunk: UIMessageChunk) => void) {
  const seen = new Set<string>();
  let steps = 0;
  let finishReason: string | undefined;
  let failure: string | undefined;
  try {
    for await (const chunk of chunks) {
      seen.add(chunk.type);
      if (chunk.type === "start-step") steps++;
      if (chunk.type === "finish") finishReason = chunk.finishReason;
      if (chunk.type === "error") failure = chunk.errorText;
      else send(chunk);
    }
  } catch (err) {
    seen.add("error");
    failure = messageOf(err);
  }
  return { seen, steps, finishReason, failure };
}

/** Save the stop before publishing an idle chat. A later reply can then clear it without racing the old turn's reports. */
export function saveStop(store: Store, id: string) {
  const stopped = { at: Date.now(), by: stopping.get(id) ?? "you" };
  return store.update(id, (t) => void (t.stopped = stopped));
}

/** Saves why a reply failed, or that the connection cut it off, with its chat, which says so till its next reply starts. */
export function saveFailure(store: Store, id: string, { failure: why = "", offline }: Pick<Going, "failure" | "offline">) {
  const failed = { at: Date.now(), why, ...(offline && { offline: true as const }) };
  return store.update(id, (t) => void (t.failed = failed));
}

/** How a reply ended, saved with its chat before that's shown idle: stopped (not by an edit, whose own reply follows), or why it was cut off. */
export async function saveEnd(store: Store, id: string, reply: Going): Promise<void> {
  if (reply.stopped ? reply.keepSteers : !wasCut(reply)) return;
  await (reply.stopped ? saveStop(store, id) : saveFailure(store, id, reply)).catch((err: unknown) => console.error("Couldn't save how a reply ended:", err));
}

/** How a reply ended: as the agent ended it (or out of steps), stopped by the user, cut off by a lost connection (it isn't over: it goes on), or failed. */
export type ReplyOutcome = "done" | "stopped" | "offline" | "error";
export const outcomeOf = (entry: Going): ReplyOutcome => {
  if (entry.stopped) return "stopped";
  if (entry.offline) return "offline";
  return entry.failure === undefined ? "done" : "error";
};

/**
 * Once quit is confirmed, stop work without starting follow-ups or treating cancellation as a finished turn. Leave each draft for
 * the next launch, each call that says what it ends with if it's stopped now (a message: whether it had left) ended so in it, as a
 * Stop would end it: the reply that goes on after the restart knows, and never does it again. What waits on the user is left
 * asking (keptAsks.ts).
 */
let closing = false;
export const isClosing = () => closing;
export function stopRepliesOnQuit(): void {
  closing = true;
  for (const entry of replies.values()) {
    if (entry.state !== "going") continue;
    entry.draft?.endCalls(entry.ends);
    entry.controller.abort();
  }
}

/** Signed out (stopSessions.ts): no reply starts till someone's signed in again. */
let held = false;
export const repliesHeld = (): boolean => held;
export const holdReplies = (on: boolean): void => void (held = on);

/** A renderer can still be closing the previous stream or reloading. Only retry the original request,
 * and only while the saved conversation still has something for the renderer to reply to. */
export function askPage(threadId: string, read: () => Promise<Thread | null>, ask: () => void, changed: () => void): void {
  const request: Reply = { state: "asked" };
  replies.set(threadId, request);
  const retry = async () => {
    if (replies.get(threadId) !== request) return;
    const thread = await read().catch(() => {});
    if (replies.get(threadId) !== request) return;
    if (thread !== undefined && (!thread || thread.archivedAt || !awaitsReply(thread))) {
      replies.delete(threadId);
      changed();
      return;
    }
    send();
  };
  const send = () => {
    ask();
    setTimeout(() => void retry(), 3000).unref();
  };
  send();
}

export const going = (threadId: string) => {
  const reply = replies.get(threadId);
  return reply?.state === "going" ? reply : undefined;
};
export const liveReply = (threadId: string): UIMessage | null => going(threadId)?.message ?? null;
const streaming = () => [...replies].flatMap(([id, reply]): [string, number][] => (reply.state === "going" && reply.since !== null ? [[id, reply.since]] : []));
/** Chats replying: one asked of its page, being set up, or streaming (a reply that ended stays till its next is asked for). */
export const replyingThreads = (): string[] => [...replies.keys()];
/** Chats a quit or a crash cut off, to go on by themselves once the window's drawn (resumeAfterQuit.ts): shown at work from its first frame, never Interrupted. */
export const goingOnSoon = new Set<string>();
/** Chats with no reply going, what they asked put away for what's sent now (queues.ts cutIn), till the reply that answers it starts. */
export const cutting = new Set<string>();
/** As the page has them (AppState.replying): those replying, those about to go on by themselves (goingOnSoon), and those cut for what's sent now (cutting). */
export const shownReplying = (): string[] => [...new Set([...replies.keys(), ...goingOnSoon, ...cutting])];
/**
 * Chats with no reply going being stopped, till their Stop's saved: asking what a quit left them asking, or about to go on by
 * themselves after it (keptAsks.ts stopAsking, stopWaiting). Shown stopped from the frame it's pressed.
 */
export const keptStopping = new Set<string>();

/**
 * Those of them stopped (stopGoing) and not ended yet: an agent can take a while to end its turn. Not one stopping for the
 * user's message (interrupted), whose Stop is still there to keep that message unanswered, till it's pressed (halted). And those
 * with none going, till their Stop's saved (keptStopping), but one cut for what's sent now (cutting), as a reply interrupted is.
 */
export const stoppingThreads = (): string[] => [
  ...[...replies].flatMap(([id, reply]) => (reply.state === "going" && reply.stopped && (!reply.interrupted || reply.halted) ? [id] : [])),
  ...[...keptStopping].filter((id) => !cutting.has(id)),
];
export const replyStarts = (): Record<string, number> => Object.fromEntries(streaming());
/** Those of them whose agent takes the user's messages as it goes, not stopped (AppState.steering). */
export const steeringThreads = (): string[] => [...replies].flatMap(([id, reply]) => (reply.state === "going" && reply.takesInput && !reply.stopped ? [id] : []));

/** Whether `reply`'s agent takes the user's messages as it goes: its loop's, or its agent's from the moment it says how. */
export function takingInput(reply: Steered, on: boolean): void {
  if (!!reply.takesInput === on) return;
  reply.takesInput = on;
  emit("state:changed");
  if (on) reply.onTakesInput?.();
}

/** Whether a reply's going in the chat: being set up, or streaming. */
export const isGoing = (threadId: string): boolean => !!going(threadId);
/** Whether it's busy: replying, or asked to (an agent's report waits till it isn't). */
export const isBusy = (threadId: string): boolean => replies.has(threadId);
