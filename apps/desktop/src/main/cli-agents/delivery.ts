import type { UIMessageChunk } from "ai";
import { inlineImage } from "../../shared/attachmentTypes";
import type { Message, ProjectSkill } from "../../shared/types";
import { modelParts, type Steered } from "../agent/loop";
import { oneAtATime } from "../layout";
import { takingInput } from "../replies";
import { cutOffAt, promptOf, sendingAt, unreadAt, wordsOf } from "./prompts";
import type { AgentTurn, CutIn, TakeInput } from "./types";

interface Delivering {
  steers: Steered | undefined;
  signal: AbortSignal;
  skills: ProjectSkill[] | undefined;
  /** Ends the app's calls under way (reply.ts appTools). */
  endCalls: () => void;
  /** What the calls under way end with if they're cut now, where that isn't only that they were (ToolContext.ends). */
  ends?: () => unknown[];
  /** What its turn answers, in words (prompts.ts askedIn), for one that can forget that as it's cut (types.ts `forgets`); null, one that can't. */
  asked: string | null;
  /** What it's said so far in the text it's writing. */
  unfinished: () => string;
  /** A message is in its conversation, here. */
  accepted: (message: Message) => void;
  /** It says a message, by ID, is in its conversation for good, a stop or not (types.ts AgentEvent's `has`). */
  had: (id: string) => void;
}

const failed = (err: unknown) => console.error("Couldn't deliver queued messages", err);

/**
 * How what the user sends as an agent works reaches it (docs/README_api.md, Messages to an agent that's working): into its turn as that
 * goes, where it can take it (`steer`); or in place of what it's doing, which every agent can have (`cutWith`: Send now). One that
 * can't take it as it goes is left it for its turn's end, queued (queues.ts).
 */
export class Delivery {
  /** Queue saves and concurrent tools may both request delivery. Keep batches in order, including the handoff at turn end. */
  private readonly serialize = oneAtATime();
  private take: TakeInput | null = null;
  /** It's given a message only as a call of its runs (types.ts `steerable`). */
  private duringCalls = false;
  /** What its turn's been asked, for one that forgets: what it answers, and each sent now since. */
  private asked: string | null;
  /** The calls under way, its own and the app's, as the chat has them. */
  private readonly calls = new Set<string>();
  /** How much it's said and done: texts begun, and calls. */
  private done = 0;
  /**
   * With it, but not read: its calls run on, and it reads them as they end; or (Codex) it hasn't said they're in its conversation. How
   * much it had done as each was placed in the chat; null, one that isn't yet.
   */
  private readonly unread = new Map<Message, number | null>();

  constructor(private readonly reply: Delivering) {
    this.asked = reply.asked;
  }

  private readonly partsOf = (message: Message) => modelParts(message, inlineImage, this.reply.skills);

  /** What it says and does, as the chat has it. With no call of its under way any more, it reads what it was given meanwhile. */
  saw(chunk: UIMessageChunk): void {
    if (chunk.type === "text-start") this.done++;
    if (chunk.type === "tool-input-available" && !this.calls.has(chunk.toolCallId)) {
      this.done++;
      this.calls.add(chunk.toolCallId);
      if (this.duringCalls) this.steer().catch(failed);
    }
    if (chunk.type !== "tool-output-available" && chunk.type !== "tool-output-error") return;
    this.calls.delete(chunk.toolCallId);
    if (this.calls.size > 0) return;
    for (const [message, placed] of this.unread) if (placed !== null) this.unread.delete(message);
  }

  /** What's waiting, into its turn as that goes, nothing stopped for it. */
  readonly steer = () => this.serialize(async () => {
    const { take, unread, calls, reply: { steers, signal, accepted } } = this;
    if (!take || !steers || signal.aborted || steers.undelivered || (this.duringCalls && calls.size === 0)) return;
    for (const message of await steers.take()) {
      unread.set(message, null);
      const place = () => {
        if (unread.delete(message)) accepted(message);
      };
      const result = await take(promptOf(this.partsOf(message)), { id: message.id, place }).catch(() => false);
      if (result === "queued") continue;
      unread.delete(message);
      if (result) {
        accepted(message);
        if (calls.size > 0) unread.set(message, this.done);
      } else if (!message.quiet) {
        // Leave the entire unacknowledged suffix together after the reply, for one follow-up. One that asks for nothing is in the chat
        // now, for its next turn: no follow-up for it.
        steers.undelivered = true;
        return;
      }
    }
  });

  /**
   * What's sent now, all of it one prompt, in place of what it's doing: told what that cuts off, as a next turn's is, and what it had
   * been given but hadn't read, which it can lose. Each message is placed as its own. Whether the agent's answering it: if not, it's
   * saved with the chat by now, for its follow-up.
   */
  private cutWith(cutIn: CutIn): Promise<boolean> {
    const { steers, signal, unfinished, accepted, endCalls } = this.reply;
    return this.serialize(async () => {
      if (!steers || signal.aborted || steers.undelivered) return false;
      const messages = await steers.take();
      const unread = [...this.unread];
      // What asks for nothing is in the chat now, for its next turn: nothing's cut for it.
      if (unread.length === 0 && messages.every((message) => message.quiet)) return true;
      const about = [...cutOffAt(unfinished(), this.asked ?? ""), ...sendingAt(this.reply.ends?.() ?? []), ...unreadAt(unread.map(([message]) => this.partsOf(message)))];
      const all = [...unread.map(([message]) => message), ...messages];
      const asked = all.map(wordsOf);
      const had = () => all.forEach(({ id }) => this.reply.had(id));
      // The calls under way end once, by the time the agent's on to the prompt: those it makes after are the prompt's.
      let cutting = true;
      const cut = () => {
        if (cutting) endCalls();
        cutting = false;
      };
      const placed = () => {
        cut();
        for (const [message, at] of unread) if (this.unread.delete(message) && at === null) accepted(message);
        messages.splice(0).forEach(accepted);
      };
      const given = await cutIn(promptOf([...about, ...messages.flatMap(this.partsOf)]), { cut, placed, had }).catch(() => false);
      steers.undelivered = !given;
      if (this.asked !== null) this.asked = [this.asked, ...asked].join("\n\n");
      return given;
    });
  }

  readonly steerable: NonNullable<AgentTurn["steerable"]> = (take, when, cutIn) => {
    const { steers } = this.reply;
    this.take = take;
    this.duringCalls = when === "call";
    if (!steers) return;
    if (cutIn) steers.cutIn = () => this.cutWith(cutIn);
    // With no way in as it goes, the user's messages stay queued, their Send now there, till its turn ends (queues.ts flushNow).
    if (!take) return;
    takingInput(steers, true);
    if (when !== "immediate" && when !== "call") return;
    steers.onQueued = () => void this.steer().catch(failed);
    steers.onQueued(); // Include messages saved while the agent was starting.
  };

  /** Its turn's over. Stopped, what it hadn't read is its next one's, with nothing it did since after it in the chat. */
  finish(): Promise<void> {
    const { steers, signal } = this.reply;
    if (steers) {
      delete steers.onQueued;
      delete steers.cutIn;
      takingInput(steers, false);
    }
    this.take = null;
    return this.serialize(async () => {
      if (steers && signal.aborted && [...this.unread.values()].some((at) => at === null || at === this.done)) steers.undelivered = true;
    });
  }
}
