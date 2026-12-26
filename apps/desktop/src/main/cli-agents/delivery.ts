import type { UIMessageChunk } from "ai";
import { inlineImage } from "../../shared/attachmentTypes";
import type { Message, ProjectSkill } from "../../shared/types";
import { modelParts, type Steered } from "../agent/loop";
import { asText } from "../json";
import { oneAtATime } from "../layout";
import { takingInput } from "../replies";
import type { McpContent } from "./bridge";
import { cutOffAt, goOnAt, promptOf, type MadeCall } from "./prompts";
import type { AgentTurn, CutIn, TakeInput } from "./types";

/** How what the user sends as an agent works reaches it (docs/design.md, Sending while a reply goes): into its turn, or in place of it. */

interface Delivering {
  steers: Steered | undefined;
  signal: AbortSignal;
  skills: ProjectSkill[] | undefined;
  /** Ends the app's calls under way (reply.ts appTools). */
  endCalls: () => void;
  /** What it's said so far in the text it's writing. */
  unfinished: () => string;
  calls: LastCalls;
  /** A message is in its conversation, here: what it was writing is over, or (`unsaid`) is as if it never was. */
  accepted: (message: Message, unsaid?: boolean) => void;
}

/** Queue saves and concurrent tools may both request delivery. Keep batches in order, including the handoff at turn end. */
export function delivery({ steers, signal, skills, endCalls, unfinished, calls, accepted }: Delivering) {
  const serialize = oneAtATime();
  let take: TakeInput | null = null;
  let cutIn: CutIn | null = null;
  /** Taken, but not with it: it had no way to take them as it goes. In between its calls, where it says when that is (`rested`), else its next turn's. */
  let held: Message[] = [];
  /** Ends the wait for the agent to hear of what's going in between its calls: what's sent now takes that along. */
  let hurry = () => {};
  const failed = (err: unknown) => console.error("Couldn't deliver queued messages", err);
  const steer = () => serialize(async () => {
    const send = take;
    if (!send || !steers || signal.aborted || steers.undelivered || held.length > 0) return;
    const messages = await steers.take();
    for (const [i, message] of messages.entries()) {
      const prompt = promptOf(modelParts(message, inlineImage, skills));
      const result = await send(prompt, { id: message.id, place: () => accepted(message) }).catch(() => false);
      // One that asks for nothing is in the chat now, for its next turn: no follow-up for it.
      if (!result && message.quiet) continue;
      // Leave the entire unacknowledged suffix together.
      if (!result) return void (held = messages.slice(i));
      if (result === true) accepted(message);
    }
  });
  /**
   * What's waiting, all of it one prompt, in place of what it's doing; each message placed as its own. Sent now, that's cut, and it's
   * told what it cuts off (`unfinished`), as a next turn's is. Between its calls (`goesOn`), none's under way: it's told to go on, and
   * what they gave. Whether the agent's answering it: if not, it's saved with the chat by now, for its follow-up, or held till it can be.
   */
  const cutWith = (cut: CutIn, goesOn: boolean) => serialize(async () => {
    if (!steers || signal.aborted || steers.undelivered) return false;
    const hurried = new Promise<false>((resolve) => (hurry = () => resolve(false)));
    const taken = await steers.take();
    const messages = [...held.splice(0), ...taken];
    // What asks for nothing is in the chat now, for its next turn: nothing's cut for it.
    if (messages.every((message) => message.quiet)) return true;
    const about = goesOn ? goOnAt(calls.made()) : cutOffAt(unfinished());
    const prompt = promptOf([...about, ...messages.flatMap((message) => modelParts(message, inlineImage, skills))]);
    const placed = (whole: boolean) => {
      for (const message of messages.splice(0)) accepted(message, goesOn && !whole);
    };
    const heard = cut(prompt, { between: goesOn, ...ending(goesOn, placed) }).catch(() => false);
    const given = await (goesOn ? Promise.race([heard, hurried]) : heard);
    if (goesOn && !given) held = messages;
    else steers.undelivered = !given;
    return given;
  });
  /**
   * The calls under way end once, by the time the agent's on to the prompt (`on`): those it makes after are the prompt's. Between its
   * calls there's none, but one it began before it heard.
   */
  const ending = (goesOn: boolean, on: (whole: boolean) => void) => {
    let over = false;
    const cut = () => {
      if (over || (goesOn && !calls.going())) return;
      over = true;
      endCalls();
    };
    const placed = (whole = false) => {
      cut();
      over = true;
      on(whole);
    };
    return { cut, placed };
  };
  const steerable: NonNullable<AgentTurn["steerable"]> = (given, when, cut) => {
    take = given;
    cutIn = cut ?? null;
    if (!steers) return;
    if (cut) steers.cutIn = () => {
      hurry();
      return cutWith(cut, false);
    };
    // Its way in said: the user's messages go into it (queues.ts flushNow), never stopping it.
    takingInput(steers, true);
    if (!given || when !== "immediate") return;
    steers.onQueued = () => void steer().catch(failed);
    steers.onQueued(); // Include messages saved while the agent was starting.
  };
  /** Its calls have all ended, as far as it says; the app's too, those it doesn't say: what it can't take as it goes can go in. */
  const rested = () => {
    if (cutIn && (!take || held.length > 0) && !calls.going()) void cutWith(cutIn, true).catch(failed);
  };
  const finish = () => {
    if (steers) {
      delete steers.onQueued;
      delete steers.cutIn;
      takingInput(steers, false);
    }
    take = null;
    cutIn = null;
    return serialize(async () => {
      if (steers && held.length > 0) steers.undelivered = true;
    });
  };
  return { steer, steerable, rested, finish };
}

/** How many of its last calls an agent's told of. */
const CALLS_TOLD = 5;

/** An agent's calls as the chat has them written, its own and the app's: the last since it last spoke, what it may be told of (goOnAt). */
export class LastCalls {
  private readonly calls = new Map<string, MadeCall & { ended: boolean }>();
  private spoke = false;

  saw(chunk: UIMessageChunk): void {
    if (chunk.type === "text-delta") this.spoke = true;
    if (chunk.type === "tool-input-available") {
      // It's spoken since those before: it had what they gave.
      if (this.spoke) this.forget(0);
      this.spoke = false;
      this.calls.set(chunk.toolCallId, { name: chunk.toolName, input: chunk.input, gave: "", ended: false });
    }
    if (chunk.type === "tool-output-available") this.end(chunk.toolCallId, chunk.dynamic ? asText(chunk.output) : "");
    if (chunk.type === "tool-output-error") this.end(chunk.toolCallId, chunk.errorText);
  }

  /** What one of the app's gave it, as it was given that: an image only said to be one. */
  gave(id: string, content: McpContent[]): void {
    const call = this.calls.get(id);
    if (call) call.gave = content.map((part) => (part.type === "text" ? part.text : "[an image]")).join("\n");
  }

  private end(id: string, gave: string): void {
    const call = this.calls.get(id);
    if (!call) return;
    Object.assign(call, { gave, ended: true });
    this.forget(CALLS_TOLD);
  }

  /** Those that have ended, but the last `kept`. */
  private forget(kept: number): void {
    const ended = [...this.calls].filter(([, call]) => call.ended);
    for (const [id] of ended.slice(0, Math.max(0, ended.length - kept))) this.calls.delete(id);
  }

  going = (): boolean => [...this.calls.values()].some((call) => !call.ended);
  made = (): MadeCall[] => [...this.calls.values()].filter((call) => call.ended);
}
