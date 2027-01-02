import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";
import { compactionShown, discardedText } from "./compacting";
import { SAID_NO, saidNo } from "./saidNo";
import { answersTaken, type Message, type RequestAnswer, type Thread, type UserRequest } from "./types";

type UserCall =
  | { name: "message"; text: string }
  | { name: "report"; text: string }
  | { name: "terminal"; text: string };

/** Resume's words, for a reply cut off partway: the Resume button's (renderer/Resume.tsx), and the app's after a quit. */
export const RESUME_WORDS = "Continue from where you were interrupted.";

/**
 * Whether a chat has something to reply to: a message to it, last; a reply that failed partway, to go on from; or one the app's
 * quit left asking the user, all of it answered since (Thread.asking), to go on with.
 */
export const awaitsReply = ({ messages, failed, asking }: Pick<Thread, "messages" | "failed" | "asking">): boolean =>
  messages.at(-1)?.role === "user" || (!!failed && messages.length > 0) || (!!asking?.length && asking.every((a) => a.answered));

/** The app's reports and command output share the user's side of the conversation. */
export function userCall(text: string): UserCall {
  const report = /^\[agent report\] ([\s\S]+)$/.exec(text)?.[1];
  if (report !== undefined) return { name: "report", text: report };
  const ran = /^\[terminal\] ([\s\S]+)$/.exec(text)?.[1];
  if (ran !== undefined) return { name: "terminal", text: ran };
  return { name: "message", text };
}

export const fromApp = (call: UserCall): call is Extract<UserCall, { name: "report" | "terminal" }> => call.name === "report" || call.name === "terminal";
export const appOutput = (message: Pick<Message, "text" | "sender" | "inboxId" | "viaChat" | "fromAgent">) =>
  !message.sender && !message.inboxId && !message.viaChat && !message.fromAgent && fromApp(userCall(message.text));

/**
 * Whether a chat whose last message came from this source can answer it (main/agent/messageChat.ts): one from another of the
 * user's own chats, there alone, its answer marked; not a teammate's chat's, nor an answer, so chats can't go on in a loop.
 */
export const answerable = (via: Message["viaChat"]): via is { id: string; title: string; answer?: true } =>
  via !== undefined && via !== true && "id" in via && !via.answer;

/**
 * A report that went on with the reply before it, no one's words (renderer/backgroundReports.ts joins them so): an agent's or
 * a command's ([agent report]), or a background agent's message.
 */
export const reportOnly = (message: Pick<Message, "role" | "text" | "sender" | "inboxId" | "viaChat" | "fromAgent">) =>
  message.role === "user" && !message.sender && !message.inboxId && !message.viaChat &&
  (message.fromAgent ? message.fromAgent.background === true : userCall(message.text).name === "report");

type ToolPart = ToolUIPart | DynamicToolUIPart;
export type Fields = Readonly<Record<string, unknown>>;

const isTool = (part: UIMessage["parts"][number]): part is ToolPart => part.type.startsWith("tool-") || part.type === "dynamic-tool";

/** Tools as earlier versions named them. */
const RENAMED: Partial<Record<string, string>> = { ask_user: "ask_user_options", wait_for_user: "ask_user_text" };
const toolName = (part: ToolPart): string => {
  const name = part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length);
  return RENAMED[name] ?? name;
};

/** Tools that put a question to the user in the chat. */
const ASKS = new Set(["ask_user_options", "ask_user_text"]);

/** A tool call's input or output, which the model wrote: each field unknown until it's checked. */
export const fieldsOf = (value: unknown): Fields => (typeof value === "object" && value !== null ? { ...value } : {});

/** Answers by question, including an earlier version's skip recorded as a tool error. */
export function questionResult(part: ToolPart): "skipped" | Fields | null {
  const name = toolName(part);
  const commandReply = name === "bash" && part.state === "output-available" && fieldsOf(part.output).ran === false;
  if (!commandReply && !ASKS.has(name)) return null;
  if (part.state === "output-error" && saidNo(part.errorText) === "Skipped") return "skipped";
  if (part.state !== "output-available") return null;
  const { skipped, answers, answer } = fieldsOf(part.output);
  if (skipped === true) return "skipped";
  // An earlier version's ask_user_text answer, the one string; now its answers, as questions' are.
  if (name === "ask_user_text" && typeof answer === "string") {
    const question = askedOf(part.input);
    return question ? { [question]: answer } : null;
  }
  return typeof answers === "object" && answers !== null ? fieldsOf(answers) : null;
}

/** What the question will return when answered; null for another request (a tool call to allow, a secret). */
export function answeredAs(request: UserRequest, answer: RequestAnswer): Fields | null {
  if (request.kind === "questions") {
    const answers = answersTaken(request.questions, answer);
    return answers ? { answers } : { skipped: true };
  }
  return null;
}

/** Show the user's answers from the frame the question goes, even before the call returns. */
export function withAnswers(messages: UIMessage[], given: ReadonlyMap<string, Fields>): UIMessage[] {
  if (given.size === 0) return messages;
  const answered = (part: UIMessage["parts"][number]): UIMessage["parts"][number] => {
    if (!isTool(part) || part.state !== "input-available") return part;
    const output = given.get(part.toolCallId);
    return output ? { ...part, state: "output-available", output } : part;
  };
  return messages.map((m) => {
    const parts = m.parts.map(answered);
    return parts.some((part, i) => part !== m.parts[i]) ? { ...m, parts } : m;
  });
}

/**
 * A reply as it's saved once it's stopped (main/replies.ts endedAsStopped, compacting.ts savedPart), shown so from the frame
 * the user's message stops it, however long its agent takes to: each call it had going ended Stopped, and a call whose input
 * was still coming, or a compaction being written, gone. A text question waiting on its card is left as it is, out of sight:
 * stopped, an agent's ends skipped (nothing to show), not Stopped. A message on its way ends so too till it's saved, which says
 * what became of it (main/sendAnswer.ts).
 */
export function withStopped(reply: UIMessage): UIMessage {
  const parts = reply.parts.flatMap((part): UIMessage["parts"] => {
    if (part.type === "data-compaction") return compactionShown(part.data) === "compacting" ? [] : [part];
    if (!isTool(part) || chatAsk(part)) return [part];
    if (part.state === "input-streaming") return [];
    return part.state === "input-available" ? [{ ...part, state: "output-error", errorText: SAID_NO.stopped }] : [part];
  });
  return parts.length === reply.parts.length && parts.every((part, i) => part === reply.parts[i]) ? reply : { ...reply, parts };
}

export const chatAsk = (call: ToolPart): boolean => toolName(call) === "ask_user_text";

/** What ask_user_text asked: its question; an earlier version's few words of what it waited for. */
export function askedOf(input: unknown): string | null {
  const { question, awaiting } = fieldsOf(input);
  const asked = typeof question === "string" ? question : awaiting;
  return typeof asked === "string" && asked.trim() ? asked : null;
}
/** The user wrote before seeing the question, so nothing was put to them. */
export const unasked = (call: ToolPart): boolean => ASKS.has(toolName(call)) && call.state === "output-available" && fieldsOf(call.output).shown === false;

/** An earlier version's text question ended its reply, answered by the next message. */
export function textPrompt(call: ToolPart): string | null {
  if (call.state !== "output-available" || !chatAsk(call) || unasked(call) || questionResult(call)) return null;
  return askedOf(call.input);
}

/** What the last reply ended waiting on the user for: its call, and its few words. */
export function waitingFor(log: UIMessage[] | Message[]): { key: string; what: string } | null {
  const last = log.at(-1);
  if (last?.role !== "assistant") return null;
  const call = last.parts?.filter(isTool).filter(chatAsk).at(-1);
  const what = call && textPrompt(call);
  return call && what ? { key: call.toolCallId, what } : null;
}

type Parts = UIMessage["parts"];

/** A reply in the order it went: the user messages saved while it ran (`arrived`) split it where it took them in (its steering-message parts), the rest after it. */
export function weave<M extends { id: string }>(arrived: M[], parts: Parts): ({ user: M } | { parts: Parts })[] {
  const waiting = new Map(arrived.map((m) => [m.id, m]));
  const out: ({ user: M } | { parts: Parts })[] = [];
  let run: Parts = [];
  const flush = () => {
    // An SDK step can start and end without output. Its marker alone doesn't answer a steer.
    if (run.some((part) => part.type !== "step-start")) out.push({ parts: run });
    run = [];
  };
  for (const part of parts) {
    const user = part.type === "steering-message" ? waiting.get(part.id) : undefined;
    if (!user) {
      if (part.type !== "steering-message" && !discardedText(part)) run.push(part);
      continue;
    }
    flush();
    out.push({ user });
    waiting.delete(user.id);
  }
  flush();
  return [...out, ...[...waiting.values()].map((user) => ({ user }))];
}

/** The chat as saved, as the AI SDK has a chat, including titles, sender and steering metadata. */
export function savedLog(messages: Thread["messages"]): UIMessage[] {
  return messages.map((m) => {
    const metadata = {
      ...(m.title && { title: m.title }), ...(m.finished && { finished: true }), ...(m.app && { app: true }), ...(m.steered && { steered: true }),
      ...(m.fromAgent && { fromAgent: m.fromAgent }), ...(m.sender && { sender: m.sender }), ...(m.inboxId && { inboxId: m.inboxId }), ...(m.viaChat && { viaChat: m.viaChat }),
    };
    return { id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }], ...(Object.keys(metadata).length > 0 && { metadata }) };
  });
}

/** On a shared task opened remotely, name the host as well as teammates. */
export function senderLabel(message: UIMessage, remote: boolean): string | undefined {
  const { sender, inboxId, app, viaChat } = fieldsOf(message.metadata);
  const { name } = fieldsOf(sender);
  if (viaChat === true) return typeof name === "string" ? name : undefined;
  if (app === true) return remote ? "Void" : undefined;
  if (typeof name === "string" && (remote || inboxId)) return name;
  return inboxId ? "Teammate" : undefined;
}

/** The chat as saved, with the reply going (`live`, unless it's saved already) where it took in the messages added as it ran. */
export function logOf(thread: Thread, live: UIMessage | null): UIMessage[] {
  const saved = savedLog(thread.messages);
  const { from, resumes } = fieldsOf(live?.metadata);
  if (!live || typeof from !== "number") return saved;
  const start = resumes === true ? from - 1 : from;
  if (saved.some((m, i) => (m.id === live.id && !(resumes === true && i === start)) || m.id.startsWith(`${live.id}-`))) return saved;
  const woven = weave(saved.slice(from), live.parts).map((piece, i): UIMessage => ("user" in piece ? piece.user : { id: `${live.id}-${i}`, role: "assistant", parts: piece.parts }));
  return [...saved.slice(0, start), ...woven];
}
