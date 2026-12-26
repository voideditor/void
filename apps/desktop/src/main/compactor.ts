import type { LanguageModel, ModelMessage, PrepareStepFunction, StepResult, ToolSet, UIMessage, UIMessageChunk } from "ai";
import { createHash, randomUUID } from "node:crypto";
import { ceiling, checkpointMessage, checkpointText, compactNow, estimate, estimateMessages, fromLatest, hasHistory, isCheckpoint, isOverflow, pending, recentText, SHRINK, summarize, summaryRoom, UNKNOWN_WINDOW, type Compaction, type Prompt } from "./compaction";

/**
 * A reply's compactions (compaction.ts; docs/design.md, Compacted). Before a call once the chat's at its window less what's kept
 * free (its ceiling), the chat's compacted: the model's sent it and asked for a summary, and the call goes on from that, the
 * user's messages it's to answer after it. A reply at work (past its first call) that comes within reach of the ceiling begins
 * that summary as it works, as OpenCode does, and at the ceiling goes on from it, the messages since it began kept as they are:
 * no wait, unless it isn't done (Compacting shows while it's awaited). Done as the reply ends, the chat's compacted there. A
 * reply that ends within reach with none it went on from (one answered without its tools, say) leaves its chat's summary being
 * written for the replies after (`carry`): the next whose chat still starts with what it summarizes takes it as its own.
 * Rejected as too long, the chat's compacted then, sent as text, and the call made again.
 *
 * A compaction's part goes where its summary ends: before the call it was begun for, after the steering that call took in. So
 * the chat read back from what's saved (fromLatest) is sent just what the model was: the summary, then what's after the part.
 */

/** A summary's begun this share of the ceiling before it, at most so many tokens: time to write one while the reply works. */
const AHEAD_SHARE = 0.15;
const AHEAD_MAX = 60_000;

/** Where a reply at work begins a summary, ahead of the ceiling. */
const aheadOf = (window: number) => ceiling(window) - Math.min(AHEAD_MAX, Math.floor(ceiling(window) * AHEAD_SHARE));
/** The most a summary's request is, sent as the chat is. */
const budgetOf = (window: number | null) => Math.max(ceiling(window ?? UNKNOWN_WINDOW), summaryRoom(window ?? UNKNOWN_WINDOW));

/** A call's tokens and its tools' results: the chat's size as the next call starts. */
export const stepSize = (step: Pick<StepResult<ToolSet>, "usage" | "toolResults">) => (step.usage.inputTokens ?? 0) + (step.usage.outputTokens ?? 0) + estimate(JSON.stringify(step.toolResults));

/** The chat's size as the model last measured it (`usage`: its last reply's, since the compaction), and what's come since. */
export function measuredSize(usage: (message: UIMessage) => number | undefined, after: UIMessage[]): number | null {
  const measured = after
    .flatMap((m, i) => {
      const used = usage(m);
      return used === undefined ? [] : [{ used, i }];
    })
    .at(-1);
  return measured ? measured.used + estimate(JSON.stringify(after.slice(measured.i + 1))) : null;
}

const part = (id: string, data: object): UIMessageChunk => ({ type: "data-compaction", id, data });
/** Whether `messages` start with `start`: the very messages, or copies of them. */
const startsWith = (messages: ModelMessage[], start: ModelMessage[]) => messages.length >= start.length && start.every((m, i) => m === messages[i] || JSON.stringify(m) === JSON.stringify(messages[i]));

/**
 * A summary begun ahead of the ceiling (or `carried` to the reply): of `basis`, the chat's first messages, the `kept` messages
 * after them saved before its part (the user's it went on from, or all since one carried) staying after it; its part's `id`,
 * placed before step `step`.
 */
interface Ahead {
  id: string;
  basis: ModelMessage[];
  kept: number;
  step: number;
  carried: boolean;
  /** Compactions made as it began: one made since, and it's out of date. */
  made: number;
  stop: AbortController;
  summary: Promise<Compaction | null>;
  /** Made; null, failed or stopped; undefined while it's written. */
  done: Compaction | null | undefined;
}

/**
 * A summary carried from a reply's end to the replies after: of the chat as saved then, its first `length` messages (`hash`
 * their fingerprint), through its message `boundary`. The chat's, not a reply's: stopping one doesn't stop it.
 */
interface Carried {
  boundary: string;
  length: number;
  hash: string;
  stop: AbortController;
  summary: Promise<Compaction | null>;
  done: Compaction | null | undefined;
}

/** Each chat's summary carried to its next reply, while the app runs. */
const carriedSummaries = new Map<string, Carried>();
const fingerprint = (messages: ModelMessage[]) => createHash("sha256").update(JSON.stringify(messages)).digest("hex");

/** A chat's carried summary given up: stopped, and gone. */
function forget(chat: string): void {
  carriedSummaries.get(chat)?.stop.abort();
  carriedSummaries.delete(chat);
}

/** Whether a chat's carried summary is done (for checks); null with none. */
export function carriedDone(chat: string): boolean | null {
  const held = carriedSummaries.get(chat);
  return held ? held.done !== undefined : null;
}

/** A reply's model, system prompt, tools and window, and its chat as saved as it ended (`usage`, its replies' measures). */
export type CarryOptions = { model: LanguageModel; system: string; tools: ToolSet; window: number | null; history: UIMessage[]; usage: (message: UIMessage) => number | undefined };

/**
 * As a reply ends (not failed), with its chat as saved: within reach of the ceiling, the chat's summary begun for the replies
 * after, unless the one carried still fits it (the chat starts with what it summarizes, and it hasn't failed); else none.
 */
export async function carry(chat: string, o: CarryOptions): Promise<void> {
  const { compaction, after, messages } = await fromLatest(o.history, o.tools);
  const kept = pending(messages);
  const basis = messages.slice(0, messages.length - kept);
  const held = carriedSummaries.get(chat);
  if (held && held.done !== null && held.length <= basis.length && fingerprint(basis.slice(0, held.length)) === held.hash) return;
  forget(chat);
  const size = measuredSize(o.usage, after) ?? estimateMessages(messages) + estimate(o.system) + estimate(JSON.stringify(Object.keys(o.tools)));
  const boundary = after.at(-1 - kept)?.id;
  if (!o.window || size < aheadOf(o.window) || boundary === undefined || !hasHistory(messages)) return;
  const stop = new AbortController();
  const summary = summarize({ ...o, messages: basis, update: compaction !== null, budget: budgetOf(o.window), asText: false, signal: stop.signal }).then(
    (text): Compaction => ({ summary: text, recent: recentText(basis.slice(isCheckpoint(basis[0]) ? 1 : 0), !!compaction?.recent, o.window), kept: 0 }),
    () => null,
  );
  const carried: Carried = { boundary, length: basis.length, hash: fingerprint(basis), stop, summary, done: undefined };
  void summary.then((done) => {
    carried.done = done;
  });
  carriedSummaries.set(chat, carried);
}

/** The fewest tokens a chat left idle is compacted at, as Claude Code's (200k): a smaller one costs little to send again. */
const IDLE_LEAST = (process.argv.includes("--mock-ai") && Number(process.env.VOID_IDLE_COMPACT_TOKENS)) || 200_000;

/**
 * A chat left idle near the end of the hour Claude's prompt cache keeps it (ai.ts), compacted while the cache still has it, so
 * the reply after the pause starts from the summary, not the whole chat sent again (Claude Code's idle compaction): as the user's
 * /compact, sent as its last reply's calls were. None if it's smaller than IDLE_LEAST, or has nothing to compact.
 */
export async function compactIdle(o: CarryOptions): Promise<Compaction | null> {
  const { after, messages } = await fromLatest(o.history, o.tools);
  const size = measuredSize(o.usage, after) ?? estimateMessages(messages) + estimate(o.system);
  return size < IDLE_LEAST || !hasHistory(messages) ? null : compactNow(o);
}

/** `promise`, or the signal's reason once it's aborted. */
export const untilAborted = <T>(promise: Promise<T>, signal: AbortSignal) =>
  new Promise<T>((resolve, reject) => {
    const stopped = () => reject(signal.reason instanceof Error ? signal.reason : new Error("Stopped."));
    if (signal.aborted) return stopped();
    signal.addEventListener("abort", stopped, { once: true });
    void promise.then(resolve, reject);
  });

/**
 * A reply's model, its system prompt and tools (a summary's request starts as its calls do), its window, and the chat's latest
 * compaction and size; and, to take the summary carried to it, its chat and the messages since that compaction (`after`), unless
 * it goes on from a reply cut off (`resumed`).
 */
export type CompactorOptions = {
  model: LanguageModel;
  system: string;
  tools: ToolSet;
  window: number | null;
  signal: AbortSignal;
  latest: Compaction | null;
  startSize: () => number;
  chat?: string | undefined;
  after?: UIMessage[] | undefined;
  resumed?: boolean | undefined;
};

export class Compactor {
  private readonly cap: number;
  private readonly begin: number | null;
  private latest: Compaction | null;
  private made = 0;
  private ahead: Ahead | null = null;
  // The step going, its messages and how many of the SDK's they stand for, and one compacted as its call was rejected, which
  // the SDK doesn't know of: what the next steps go on from.
  private step = 0;
  private current: ModelMessage[] = [];
  private currentFrom = 0;
  private replaced: { messages: ModelMessage[]; from: number } | null = null;
  private overflowed = false;
  /** The step before whose call (or as whose call was rejected) the latest compaction was made; the steps, as the reply ended. */
  private compactedAt: number | null = null;
  private readonly places = new Places();

  constructor(private readonly o: CompactorOptions) {
    this.cap = ceiling(o.window ?? UNKNOWN_WINDOW);
    this.begin = o.window ? aheadOf(o.window) : null;
    this.latest = o.latest;
  }

  /** Before each call: at the ceiling, the chat compacted; within reach of it, a summary begun. */
  prepareStep = async ({ messages, steps, stepNumber, experimental_steeringMessages: steered = [] }: Parameters<PrepareStepFunction<ToolSet>>[0]) => {
    this.step = stepNumber;
    let now = this.replaced ? [...this.replaced.messages, ...messages.slice(this.replaced.from)] : messages;
    let override = this.replaced !== null;
    this.replaced = null;
    if (stepNumber === 0) this.adopt(now, steered.length);
    // The last call's tokens and its tools' results; at the reply's start, as the chat was last measured.
    const last = steps.at(-1);
    const compacted = await this.due(now, stepNumber, last ? stepSize(last) : this.o.startSize());
    if (compacted) {
      now = compacted;
      override = true;
    }
    this.current = now;
    this.currentFrom = override ? now.length : messages.length;
    return override ? { messages: now } : undefined;
  };

  /** Rejected as too long: the chat compacted, sent as text, once, and the call made again. */
  overflow = async (error: unknown, prompt: Prompt): Promise<Prompt | null> => {
    if (this.overflowed || !isOverflow(error)) return null;
    this.overflowed = true;
    const { data, messages } = await this.compact(this.current, this.step, estimateMessages(this.current) + estimate(this.o.system));
    this.replaced = { messages, from: this.currentFrom };
    return [...prompt.filter((m) => m.role === "system"), { role: "user", content: [{ type: "text", text: checkpointText(data) }] }, ...prompt.slice(prompt.length - data.kept)];
  };

  /**
   * Compacted since a call was last measured (none of its steps ended after it, or as the reply ended): that call's size isn't
   * the chat's, which the next reply measures again from the compaction on.
   */
  get unmeasured(): boolean {
    return this.compactedAt !== null && this.places.stepsEnded <= this.compactedAt;
  }

  /** Whether the summary begun ahead is done (for checks); null with none. */
  get aheadDone(): boolean | null {
    return this.ahead ? this.ahead.done !== undefined : null;
  }

  /** The reply's chunks with its compactions' parts in place; ended (not stopped), the chat compacted there if its summary's done. */
  parts(): TransformStream<UIMessageChunk, UIMessageChunk> {
    return this.places.stream(
      () => this.atEnd(),
      () => this.drop(false),
    );
  }

  /** The chat compacted before step `step`'s call, at the ceiling; within reach of it, the reply at work, a summary begun. */
  private async due(now: ModelMessage[], step: number, size: number): Promise<ModelMessage[] | null> {
    if (this.begin === null) return null;
    if (size < this.cap) {
      // A reply answered in its first call doesn't begin one it won't need.
      if (step > 0 && size >= this.begin && !this.ahead && hasHistory(now)) this.beginAhead(now, step);
      return null;
    }
    const ahead = this.usable(now);
    const gone = ahead ? await this.goOn(ahead, now, step) : null;
    if (gone) return this.fit(gone, step);
    this.o.signal.throwIfAborted();
    return hasHistory(now) ? (await this.compact(now, step, null)).messages : null;
  }

  /**
   * At the reply's start, the summary carried to it, if the chat still starts with what it summarizes: as its own, the messages
   * saved since it (and the steering taken in now) after it. Not for a retry, going on in the message it cut off, whose parts
   * before its own couldn't stay after the summary.
   */
  private adopt(now: ModelMessage[], steered: number): void {
    const chat = this.o.chat;
    const held = chat === undefined ? undefined : carriedSummaries.get(chat);
    if (chat === undefined || !held || this.o.resumed || this.begin === null) return;
    const after = this.o.after ?? [];
    const at = after.findIndex((m) => m.id === held.boundary);
    if (held.done === null || at < 0 || held.length > now.length || fingerprint(now.slice(0, held.length)) !== held.hash) return forget(chat);
    const ahead: Ahead = { id: randomUUID(), basis: now.slice(0, held.length), kept: after.length - 1 - at + steered, step: 0, carried: true, made: this.made, stop: held.stop, summary: held.summary, done: held.done };
    void held.summary.then((done) => {
      ahead.done = done;
    });
    this.ahead = ahead;
    this.places.before(0, part(ahead.id, {}));
  }

  /** Begins the summary of the chat's messages before the user's at its end, as the reply goes on; its part placed where it ends. */
  private beginAhead(now: ModelMessage[], step: number): void {
    const kept = pending(now);
    const basis = now.slice(0, now.length - kept);
    const latest = this.latest;
    const stop = new AbortController();
    const signal = AbortSignal.any([this.o.signal, stop.signal]);
    const summary = summarize({ ...this.o, messages: basis, update: latest !== null, budget: budgetOf(this.o.window), asText: false, signal }).then(
      (text): Compaction => ({ summary: text, recent: recentText(basis.slice(isCheckpoint(basis[0]) ? 1 : 0), !!latest?.recent, this.o.window), kept }),
      () => null,
    );
    const ahead: Ahead = { id: randomUUID(), basis, kept, step, carried: false, made: this.made, stop, summary, done: undefined };
    void summary.then((done) => {
      ahead.done = done;
    });
    this.ahead = ahead;
    this.places.before(step, part(ahead.id, {}));
  }

  /** The summary begun ahead, if nothing's been compacted since and the chat still starts with what it summarizes; else it's stopped. */
  private usable(now: ModelMessage[]): Ahead | null {
    const ahead = this.ahead;
    if (ahead && ahead.made === this.made && startsWith(now, ahead.basis)) return ahead;
    this.drop();
    return null;
  }

  /** The chat gone on from the summary begun ahead (Compacting while it's awaited), the messages since it began kept; its part made. */
  private async goOn(ahead: Ahead, now: ModelMessage[], step: number): Promise<ModelMessage[] | null> {
    const wait = ahead.done === undefined ? randomUUID() : null;
    if (wait) this.places.show(part(wait, { compacting: true }), step);
    // One carried isn't the reply's to stop: the reply stopped, it's left to the replies after.
    const data = ahead.carried ? await untilAborted(ahead.summary, this.o.signal) : await ahead.summary;
    this.ahead = null;
    if (ahead.carried && this.o.chat !== undefined) carriedSummaries.delete(this.o.chat);
    const made = data && { ...data, kept: ahead.kept };
    if (made) {
      this.made++;
      this.latest = made;
      this.compactedAt = step;
      // Its part not out yet (carried, gone on from before the reply's first call): placed with it.
      if (ahead.step === step) this.places.before(step, part(ahead.id, made));
      else this.places.show(part(ahead.id, made), step);
    }
    if (wait) this.places.show(part(wait, {}), step);
    return made ? [checkpointMessage(made), ...now.slice(ahead.basis.length)] : null;
  }

  /** The chat gone on from a summary, compacted again if it and what's kept beside it are still at the ceiling. */
  private async fit(messages: ModelMessage[], step: number): Promise<ModelMessage[]> {
    const size = estimateMessages(messages) + estimate(this.o.system) + estimate(JSON.stringify(Object.keys(this.o.tools)));
    return size < this.cap || !hasHistory(messages) ? messages : (await this.compact(messages, step, null)).messages;
  }

  /** The chat compacted before step `at`'s call (Compacting while it's written), the user's messages it's to answer after the summary. */
  private async compact(messages: ModelMessage[], at: number, rejected: number | null) {
    this.drop();
    const wait = randomUUID();
    this.places.show(part(wait, { compacting: true }), at);
    let made = false;
    try {
      const kept = pending(messages);
      const conversation = messages.slice(0, messages.length - kept);
      // Sent as it is while it fits the window less the summary's room; rejected, as text, a share of what was.
      const budget = rejected === null ? budgetOf(this.o.window) : Math.min(this.cap, Math.floor(rejected * SHRINK));
      const summary = await summarize({ ...this.o, messages: conversation, update: this.latest !== null, budget, asText: rejected !== null });
      const data: Compaction = { summary, recent: recentText(conversation.slice(isCheckpoint(conversation[0]) ? 1 : 0), !!this.latest?.recent, this.o.window), kept };
      this.made++;
      this.latest = data;
      this.compactedAt = at;
      made = true;
      // Compacting gives way to it as the call starts: where its summary ends, after the steering that call took in.
      this.places.before(at, part(wait, {}));
      this.places.before(at, part(randomUUID(), data));
      return { data, messages: [checkpointMessage(data), ...messages.slice(messages.length - kept)] };
    } finally {
      if (!made) this.places.show(part(wait, {}), at);
    }
  }

  /** As the reply ends, not stopped: the chat compacted there if the summary begun ahead is done; else that's stopped (or carried on). */
  private atEnd(): UIMessageChunk[] {
    const ahead = this.usable(this.current);
    if (!ahead?.done) {
      this.drop(false);
      return [];
    }
    this.ahead = null;
    if (ahead.carried && this.o.chat !== undefined) carriedSummaries.delete(this.o.chat);
    const made = { ...ahead.done, kept: ahead.kept };
    this.made++;
    this.latest = made;
    this.compactedAt = this.places.stepsEnded;
    return [part(ahead.id, made)];
  }

  /** The summary begun ahead given up (stopped); one carried, given up too, or (`discard` false) left to the replies after. */
  private drop(discard = true): void {
    const ahead = this.ahead;
    this.ahead = null;
    if (!ahead) return;
    if (!ahead.carried) ahead.stop.abort();
    else if (discard && this.o.chat !== undefined) forget(this.o.chat);
  }
}

/**
 * Where a reply's compaction parts go among its chunks: before a step's start (after the steering it takes in); or at once, but
 * after all the chunks of the steps before (which may not all have passed yet, the page reading behind). However the reply
 * ends (stopped, failed or done), no Compacting is left showing.
 */
class Places {
  private readonly starting = new Map<number, UIMessageChunk[]>();
  private readonly shown: { chunk: UIMessageChunk; after: number }[] = [];
  /** Compacting's parts showing. */
  private readonly going = new Set<string>();
  private out: TransformStreamDefaultController<UIMessageChunk> | null = null;
  private started = false;
  /** Steps whose start, and whose end, have passed. */
  private starts = 0;
  private ends = 0;

  get stepsEnded(): number {
    return this.ends;
  }

  before(step: number, chunk: UIMessageChunk): void {
    this.starting.set(step, [...(this.starting.get(step) ?? []), chunk]);
  }

  /** As soon as all the chunks of the steps before `after` have passed. */
  show(chunk: UIMessageChunk, after: number): void {
    this.shown.push({ chunk, after });
    this.flush();
  }

  stream(end: () => UIMessageChunk[], close: () => void): TransformStream<UIMessageChunk, UIMessageChunk> {
    let stopped = false;
    return new TransformStream<UIMessageChunk, UIMessageChunk>({
      start: (controller) => {
        this.out = controller;
      },
      transform: (chunk, controller) => {
        if (chunk.type === "abort" || chunk.type === "error") stopped = true;
        if (chunk.type === "start-step") for (const placed of this.take(this.starts++)) this.send(controller, placed);
        if (chunk.type === "finish" && !stopped) for (const placed of end()) this.send(controller, placed);
        if (chunk.type === "abort" || chunk.type === "error" || chunk.type === "finish") this.clear(controller);
        controller.enqueue(chunk);
        if (chunk.type === "start") this.started = true;
        if (chunk.type === "finish-step") this.ends++;
        this.flush();
      },
      flush: (controller) => {
        this.clear(controller);
        this.out = null;
        close();
      },
    });
  }

  /** A part enqueued, Compacting's kept track of. */
  private send(out: TransformStreamDefaultController<UIMessageChunk>, chunk: UIMessageChunk): void {
    out.enqueue(chunk);
    if (chunk.type !== "data-compaction" || chunk.id === undefined) return;
    if (typeof chunk.data === "object" && chunk.data !== null && "compacting" in chunk.data) this.going.add(chunk.id);
    else this.going.delete(chunk.id);
  }

  /** Any Compacting still showing, cleared. */
  private clear(out: TransformStreamDefaultController<UIMessageChunk>): void {
    for (const id of this.going) out.enqueue(part(id, {}));
    this.going.clear();
  }

  private take(step: number): UIMessageChunk[] {
    const placed = this.starting.get(step) ?? [];
    this.starting.delete(step);
    return placed;
  }

  private flush(): void {
    const out = this.out;
    if (!out || !this.started) return;
    for (let next = this.shown[0]; next && next.after <= this.ends; next = this.shown[0]) {
      this.shown.shift();
      try {
        this.send(out, next.chunk);
      } catch {
        // The reply's over: nothing to show it in.
      }
    }
  }
}
