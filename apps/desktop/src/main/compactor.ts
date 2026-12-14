import type { LanguageModel, ModelMessage, PrepareStepFunction, StepResult, ToolSet, UIMessage, UIMessageChunk } from "ai";
import { randomUUID } from "node:crypto";
import { ceiling, checkpointMessage, checkpointText, estimate, estimateMessages, hasHistory, isCheckpoint, isOverflow, pending, recentText, SHRINK, summarize, summaryRoom, UNKNOWN_WINDOW, type Compaction, type Prompt } from "./compaction";

/**
 * A reply's compactions (compaction.ts; docs/design.md, Compacted). Before a call once the chat's at its window less what's kept
 * free (its ceiling), the chat's compacted: the model's sent it and asked for a summary, and the call goes on from that, the
 * user's messages it's to answer after it. A reply at work (past its first call) that comes within reach of the ceiling begins
 * that summary as it works, as OpenCode does, and at the ceiling goes on from it, the messages since it began kept as they are:
 * no wait, unless it isn't done (Compacting shows while it's awaited). Done as the reply ends, the chat's compacted there.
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

/** A summary begun ahead of the ceiling: of `basis`, the chat's first messages (the user's `kept` after them stay after it); its part's `id`. */
interface Ahead {
  id: string;
  basis: ModelMessage[];
  kept: number;
  /** Compactions made as it began: one made since, and it's out of date. */
  made: number;
  stop: AbortController;
  summary: Promise<Compaction | null>;
  /** Made; null, failed or stopped; undefined while it's written. */
  done: Compaction | null | undefined;
}

/** A reply's model, its system prompt and tools (a summary's request starts as its calls do), its window, and the chat's latest compaction and size. */
export type CompactorOptions = { model: LanguageModel; system: string; tools: ToolSet; window: number | null; signal: AbortSignal; latest: Compaction | null; startSize: () => number };

export class Compactor {
  /** Compacted as the reply ended: its last call's size isn't the chat's any more. */
  endedCompacted = false;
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
  private readonly places = new Places();

  constructor(private readonly o: CompactorOptions) {
    this.cap = ceiling(o.window ?? UNKNOWN_WINDOW);
    this.begin = o.window ? aheadOf(o.window) : null;
    this.latest = o.latest;
  }

  /** Before each call: at the ceiling, the chat compacted; within reach of it, a summary begun. */
  prepareStep = async ({ messages, steps, stepNumber }: Parameters<PrepareStepFunction<ToolSet>>[0]) => {
    this.step = stepNumber;
    let now = this.replaced ? [...this.replaced.messages, ...messages.slice(this.replaced.from)] : messages;
    let override = this.replaced !== null;
    this.replaced = null;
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

  /** Whether the summary begun ahead is done (for checks); null with none. */
  get aheadDone(): boolean | null {
    return this.ahead ? this.ahead.done !== undefined : null;
  }

  /** The reply's chunks with its compactions' parts in place; ended (not stopped), the chat compacted there if its summary's done. */
  parts(): TransformStream<UIMessageChunk, UIMessageChunk> {
    return this.places.stream(
      () => this.atEnd(),
      () => this.drop(),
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

  /** Begins the summary of the chat's messages before the user's at its end, as the reply goes on; its part placed where it ends. */
  private beginAhead(now: ModelMessage[], step: number): void {
    const kept = pending(now);
    const basis = now.slice(0, now.length - kept);
    const latest = this.latest;
    const stop = new AbortController();
    const signal = AbortSignal.any([this.o.signal, stop.signal]);
    const summary = summarize({ ...this.o, messages: basis, update: latest !== null, budget: this.budget(), asText: false, signal }).then(
      (text): Compaction => ({ summary: text, recent: recentText(basis.slice(isCheckpoint(basis[0]) ? 1 : 0), !!latest?.recent), kept }),
      () => null,
    );
    const ahead: Ahead = { id: randomUUID(), basis, kept, made: this.made, stop, summary, done: undefined };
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
    const data = await ahead.summary;
    this.ahead = null;
    if (data) {
      this.made++;
      this.latest = data;
      this.places.show(part(ahead.id, data), step);
    }
    if (wait) this.places.show(part(wait, {}), step);
    return data ? [checkpointMessage(data), ...now.slice(ahead.basis.length)] : null;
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
      const budget = rejected === null ? this.budget() : Math.min(this.cap, Math.floor(rejected * SHRINK));
      const summary = await summarize({ ...this.o, messages: conversation, update: this.latest !== null, budget, asText: rejected !== null });
      const data: Compaction = { summary, recent: recentText(conversation.slice(isCheckpoint(conversation[0]) ? 1 : 0), !!this.latest?.recent), kept };
      this.made++;
      this.latest = data;
      made = true;
      // Compacting gives way to it as the call starts: where its summary ends, after the steering that call took in.
      this.places.before(at, part(wait, {}));
      this.places.before(at, part(randomUUID(), data));
      return { data, messages: [checkpointMessage(data), ...messages.slice(messages.length - kept)] };
    } finally {
      if (!made) this.places.show(part(wait, {}), at);
    }
  }

  /** As the reply ends, not stopped: the chat compacted there if the summary begun ahead is done; else that's stopped. */
  private atEnd(): UIMessageChunk[] {
    const ahead = this.usable(this.current);
    if (!ahead?.done) {
      this.drop();
      return [];
    }
    this.ahead = null;
    this.made++;
    this.latest = ahead.done;
    this.endedCompacted = true;
    return [part(ahead.id, ahead.done)];
  }

  private drop(): void {
    this.ahead?.stop.abort();
    this.ahead = null;
  }

  /** The most a summary's request is, sent as the chat is. */
  private budget(): number {
    return Math.max(this.cap, summaryRoom(this.o.window ?? UNKNOWN_WINDOW));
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
