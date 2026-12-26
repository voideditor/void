import type { UIMessageChunk } from "ai";
import { inlineImage } from "../../shared/attachmentTypes";
import type { Message, ProjectSkill } from "../../shared/types";
import { modelParts, type Steered } from "../agent/loop";
import { asText } from "../json";
import { oneAtATime } from "../layout";
import { takingInput } from "../replies";
import type { McpContent } from "./bridge";
import { cutOffAt, promptOf, soFarAt, unreadAt, type Step } from "./prompts";
import type { AgentTurn, CutIn, TakeInput } from "./types";

/** How what the user sends as an agent works reaches it (docs/design.md, Sending while a reply goes): into its turn as that goes, or in place of it. */

interface Delivering {
  steers: Steered | undefined;
  signal: AbortSignal;
  skills: ProjectSkill[] | undefined;
  /** Ends the app's calls under way (reply.ts appTools). */
  endCalls: () => void;
  /** What it's said so far in the text it's writing. */
  unfinished: () => string;
  soFar: SoFar;
  /** A message is in its conversation, here: what it was writing is over, or (`unsaid`) is as if it never was. */
  accepted: (message: Message, unsaid?: boolean) => void;
}

const failed = (err: unknown) => console.error("Couldn't deliver queued messages", err);

export class Delivery {
  /** Queue saves and concurrent tools may both request delivery. Keep batches in order, including the handoff at turn end. */
  private readonly serialize = oneAtATime();
  private take: TakeInput | null = null;
  /** It's given a message only as a call of its runs, and can forget a turn that's cut (types.ts `steerable`): an ACP agent. */
  private acp = false;
  private cut: CutIn | null = null;
  /** Taken, but not with it: it had no way to take them as it goes. In between its calls, where it says when that is (`rested`), else its next turn's. */
  private held: Message[] = [];
  /**
   * With it, but not read: its calls run on, and it reads them as they end; or (Codex) it hasn't said they're in its conversation. How
   * much it had said and done as each was placed in the chat; null, one that isn't yet.
   */
  private readonly unread = new Map<Message, number | null>();
  /** Ends the wait for the agent to hear of what's going in between its calls: what's sent now takes that along. */
  private hurry = () => {};

  constructor(private readonly reply: Delivering) {
    reply.soFar.changed = () => this.callsChanged();
  }

  private readonly partsOf = (message: Message) => modelParts(message, inlineImage, this.reply.skills);

  /** What's waiting, into its turn as that goes, nothing stopped for it. */
  readonly steer = () => this.serialize(async () => {
    const { take, unread, reply: { steers, signal, soFar, accepted } } = this;
    if (!take || !steers || signal.aborted || steers.undelivered || this.held.length > 0 || (this.acp && !soFar.going())) return;
    const messages = await steers.take();
    for (const [i, message] of messages.entries()) {
      unread.set(message, null);
      const place = () => {
        if (unread.delete(message)) accepted(message);
      };
      const result = await take(promptOf(this.partsOf(message)), { id: message.id, place }).catch(() => false);
      if (result === "queued") continue;
      unread.delete(message);
      if (result) {
        accepted(message);
        if (soFar.going()) unread.set(message, soFar.done);
      }
      // Leave the entire unacknowledged suffix together. One that asks for nothing is in the chat now, for its next turn: no follow-up for it.
      else if (!message.quiet) return void (this.held = messages.slice(i));
    }
  });

  /** A call of its began, or ended: with none under way, it reads what it was given meanwhile. */
  private callsChanged(): void {
    if (this.reply.soFar.going()) return void (this.acp && this.steer().catch(failed));
    for (const [message, placed] of this.unread) if (placed !== null) this.unread.delete(message);
  }

  /**
   * What's waiting, all of it one prompt, in place of what it's doing; each message placed as its own. Sent now, that's cut, and it's
   * told what it cuts off (`unfinished`), as a next turn's is, and what it hadn't read. Between its calls (`goesOn`), none's under way,
   * and it's told to go on. An ACP agent's told what its turn has come to, which it may be without. Whether the agent's answering it:
   * if not, it's saved with the chat by now, for its follow-up, or held till it can be.
   */
  private cutWith(cut: CutIn, goesOn: boolean): Promise<boolean> {
    const { steers, signal, soFar, unfinished, accepted } = this.reply;
    return this.serialize(async () => {
      if (!steers || signal.aborted || steers.undelivered) return false;
      const hurried = new Promise<false>((resolve) => (this.hurry = () => resolve(false)));
      const taken = await steers.take();
      const messages = [...this.held.splice(0), ...taken];
      const unread = goesOn ? [] : [...this.unread];
      // What asks for nothing is in the chat now, for its next turn: nothing's cut for it.
      if (unread.length === 0 && messages.every((message) => message.quiet)) return true;
      const cutOff = this.acp ? soFarAt(soFar.less(unread.map(([message]) => message.id)), goesOn) : cutOffAt(unfinished());
      const about = [...cutOff, ...unreadAt(unread.map(([message]) => this.partsOf(message)))];
      const placed = (whole: boolean) => {
        for (const [message, at] of unread) if (this.unread.delete(message) && at === null) accepted(message);
        for (const message of messages.splice(0)) accepted(message, goesOn && !whole);
      };
      const heard = cut(promptOf([...about, ...messages.flatMap(this.partsOf)]), { between: goesOn, ...this.ending(goesOn, placed) }).catch(() => false);
      const given = await (goesOn ? Promise.race([heard, hurried]) : heard);
      if (goesOn && !given) this.held = messages;
      else steers.undelivered = !given;
      return given;
    });
  }

  /**
   * The calls under way end once, by the time the agent's on to the prompt (`on`): those it makes after are the prompt's. Between its
   * calls there's none, but one it began before it heard.
   */
  private ending(goesOn: boolean, on: (whole: boolean) => void) {
    const { soFar, endCalls } = this.reply;
    let over = false;
    const cut = () => {
      if (over || (goesOn && !soFar.going())) return;
      over = true;
      endCalls();
    };
    const placed = (whole = false) => {
      cut();
      over = true;
      on(whole);
    };
    return { cut, placed };
  }

  readonly steerable: NonNullable<AgentTurn["steerable"]> = (take, when, cut) => {
    const { steers } = this.reply;
    this.take = take;
    this.acp = when === "call";
    this.cut = cut ?? null;
    if (!steers) return;
    if (cut) steers.cutIn = () => {
      this.hurry();
      return this.cutWith(cut, false);
    };
    // Its way in said: the user's messages go into it (queues.ts flushNow), never stopping it.
    takingInput(steers, true);
    if (!take || when === "tool") return;
    steers.onQueued = () => void this.steer().catch(failed);
    steers.onQueued(); // Include messages saved while the agent was starting.
  };

  /** Its calls have all ended, as far as it says; the app's too, those it doesn't say: what it can't take as it goes can go in. */
  readonly rested = () => {
    if (this.cut && (!this.take || this.held.length > 0) && !this.reply.soFar.going()) void this.cutWith(this.cut, true).catch(failed);
  };

  /** Its turn's over. What it hasn't had is its next one's; stopped, what it hadn't read too, with nothing it did since after it in the chat. */
  finish(): Promise<void> {
    const { steers, signal, soFar } = this.reply;
    if (steers) {
      delete steers.onQueued;
      delete steers.cutIn;
      takingInput(steers, false);
    }
    this.take = null;
    this.cut = null;
    return this.serialize(async () => {
      const unread = signal.aborted && [...this.unread.values()].some((at) => at === null || at === soFar.done);
      if (steers && (unread || this.held.length > 0)) steers.undelivered = true;
    });
  }
}

/** Of how many of its last calls what they gave is kept, to be told of. */
const GAVE_KEPT = 5;

/** What an agent's turn has come to so far, as the chat has it: what the user asked, and sent since; what it's said; and its calls, its own and the app's. */
export class SoFar {
  private readonly steps = new Map<string, Step>();
  /** Its calls whose results are kept, as they ended. */
  private readonly given: string[] = [];
  /** How much it's said and done: texts begun, and calls. */
  done = 0;
  /** Hears each call begin, and end. */
  changed = () => {};

  constructor(asked: string) {
    this.steps.set("asked", { user: asked });
  }

  saw(chunk: UIMessageChunk): void {
    if (chunk.type === "text-start") {
      this.done++;
      this.steps.set(chunk.id, { you: "" });
    }
    if (chunk.type === "text-delta") {
      const step = this.steps.get(chunk.id);
      if (step && "you" in step) step.you += chunk.delta;
    }
    if (chunk.type === "text-end" && chunk.providerMetadata?.void?.discarded) this.steps.delete(chunk.id);
    if (chunk.type === "steering-message") this.steps.set(chunk.id, { user: chunk.parts.map((part) => (part.type === "text" ? part.text : "[a file]")).join("\n") });
    if (chunk.type === "tool-input-available") this.began(chunk.toolCallId, { call: chunk.toolName, input: chunk.input });
    if (chunk.type === "tool-output-available") this.end(chunk.toolCallId, chunk.dynamic ? asText(chunk.output) : "");
    if (chunk.type === "tool-output-error") this.end(chunk.toolCallId, chunk.errorText);
  }

  /** What one of the app's gave it, as it was given that: an image only said to be one. */
  gave(id: string, content: McpContent[]): void {
    const step = this.steps.get(id);
    if (step && "call" in step) step.gave = content.map((part) => (part.type === "text" ? part.text : "[an image]")).join("\n");
  }

  /** Begun, or said again with more of what it's given. */
  private began(id: string, call: { call: string; input: unknown }): void {
    const known = this.steps.has(id);
    this.steps.set(id, { ...call, going: true });
    if (known) return;
    this.done++;
    this.changed();
  }

  private end(id: string, gave: string): void {
    const step = this.steps.get(id);
    if (!step || !("call" in step)) return;
    Object.assign(step, { gave, going: false });
    this.given.push(id);
    const old = this.given.length > GAVE_KEPT ? this.steps.get(this.given.shift() ?? "") : undefined;
    if (old && "call" in old) delete old.gave;
    this.changed();
  }

  going = (): boolean => [...this.steps.values()].some((step) => "call" in step && step.going);
  /** All of it, but the messages `ids`. */
  less = (ids: string[]): Step[] => [...this.steps].flatMap(([id, step]) => (ids.includes(id) ? [] : [step]));
}
