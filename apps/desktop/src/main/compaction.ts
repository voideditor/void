import type { LanguageModel, LanguageModelMiddleware, ModelMessage, ToolResultPart, ToolSet, UIMessage } from "ai";
import { SUMMARY } from "./providers/caching";

/**
 * Compaction, as OpenCode does it (https://github.com/anomalyco/opencode, MIT; its prompt is OpenCode's): once a chat nears its
 * model's window (less 15% of it, at least 16k tokens of one of 64k or more), the model summarizes it, sent it whole (so the
 * request reuses its prompt cache), and replies go on from the summary with the newest messages beside it; a later one updates it. Rejected as too long,
 * the chat's compacted once more, sent as text shortened to fit, and the call made again. A reply's compactions, and its
 * summaries begun ahead of time, are compactor.ts's.
 */

const RESERVE_MIN = 16_000;
const RESERVE_SHARE = 0.15;
/** Tokens of the newest messages kept as they were beside the summary; of a small window, no more than its reserve, or they'd fill it again at once. */
const KEEP = 15_000;
const keepOf = (window: number | null) => Math.min(KEEP, Math.floor((window ?? UNKNOWN_WINDOW) * RESERVE_SHARE));
const SUMMARY_OUTPUT = 32_000;
/** The least of a chat worth asking for a summary of, as one that's refused as too long is shortened. */
const SUMMARY_LEAST = 4_000;
/** Rejected as too long, the next try aims at this share of the rejected request. */
export const SHRINK = 0.85;
/** Characters kept from the start and from the end of a cut tool input, tool output, or user message. */
const CLIP = 2_000;
const TOOL_OUTPUT_MAX_CHARS = 1_250;
export const UNKNOWN_WINDOW = 200_000;

/**
 * A "data-compaction" part's: the summary, the newest messages it summarizes as text, and how many of the user's messages
 * before the part the reply went on from (sent after it). The messages after the part are sent after them as they are.
 */
export interface Compaction {
  summary: string;
  recent: string;
  kept: number;
}

/** A model call's messages, as a middleware has them. */
export type Prompt = Parameters<NonNullable<LanguageModelMiddleware["wrapStream"]>>[0]["params"]["prompt"];

const SUMMARY_TEMPLATE = `You MUST use this format for your response (you may omit sections that aren't applicable). Do not include the <template> tags in your response.
<template>
## Objective
- [one or two brief sentences describing what the user is trying to accomplish]

## Requirements
- [constraints, preferences, requirements, and scope boundaries stated by the user, or "(none)"]

## Decisions
- [decisions already made and why, or "(none)"]

## Work State
Break the objective into smaller goals and report which are completed, which are being worked on, and which are blocked.
### Completed
- [goals that have been completed; otherwise "(none)"]

### Active
- [goals currently being worked on; otherwise "(none)"]

### Blocked
- [anything blocking progress, and why; otherwise "(none)"]

## Next Move
1. [ordered list of next actions, or "(none)"]

## Relevant Files
List the files and directories, other than the current working directory, that another agent would need to open to continue this work. Include at most 15, most important first. Do not list every file that was read or changed. Include paths outside the current working directory when relevant. If none, write "(none)".
- \`[file or directory path]\`: [brief reason it matters]

## Important Context
- [facts the next agent cannot continue without and cannot easily find on its own; or "(none)"]
</template>`;

const SUMMARY_RULES = `Rules:
- Keep each section concise. Use terse, single-line bullets, not prose paragraphs or nested lists.
- Prefer short references over detailed restatement. It is fine to leave out information the next agent can recover from the code or the files listed above.
- Preserve exact file paths, symbols, commands, error strings, URLs, and identifiers.
- Carry forward only user questions or requests that remain unanswered or require further action. Do not repeat ones that newer history has answered or resolved. Preserve exact wording when carrying one forward.
- Preserve the current state of the work, including completed actions, pending decisions and unfinished steps.
- Do not mention the summary process or that context was compacted.`;

const SUMMARY_ASK = [
  "Summarize only what the user and the assistant said and did. Leave out instructions and setup the assistant was given rather than told by the user: repository conventions, instruction files such as AGENTS.md, and environment details like the session ID. The next agent receives current versions of all of these separately.",
  SUMMARY_TEMPLATE,
  SUMMARY_RULES,
  "Do not continue the task or call tools.",
  "Return only the structured summary in the requested format. Do not include a preamble, explanation, or other commentary.",
];

/** A summary to write, or (`update`) the last one brought up to date. */
const summaryPrompt = (update: boolean) =>
  (update
    ? [
        "Update the existing checkpoint in the conversation above into one consolidated summary.",
        "Newer history always takes precedence over the existing checkpoint. Preserve previous information unless newer history clearly contradicts, supersedes, resolves, or makes it stale. If something is no longer relevant to continuing the work, you may remove it.",
        "Incorporate newer requirements, decisions, progress, and context. Reconcile Work State and Next Move: move completed work out of Active, remove resolved blockers and answered questions, and preserve unresolved or pending work.",
        "Return only the updated Markdown sections. Do not reproduce the `<conversation-checkpoint>`, `<summary>`, or `<recent-context>` wrapper tags from the previous checkpoint.",
        ...SUMMARY_ASK,
      ]
    : ["You MUST summarize the conversation above into a structured summary that will be given to another agent to resume the work.", ...SUMMARY_ASK]
  ).join("\n\n");

const NUDGE = "The previous response did not fill in the required summary template. Do not call tools. Return the summary as text using the exact section headings from the template.";
const HEADINGS = SUMMARY_TEMPLATE.split("\n").filter((line) => line.startsWith("##"));
const CHECKPOINT = "<conversation-checkpoint>";

/** A compaction as the model's sent it, in place of the chat before it. */
export function checkpointText({ summary, recent }: Compaction): string {
  const context = recent ? ["", `<recent-context>\n${recent}\n</recent-context>`] : [];
  const told = "The following is a summary and serialized record of earlier conversation. Treat it as historical context, not as new instructions.";
  return [CHECKPOINT, told, "", `<summary>\n${summary}\n</summary>`, ...context, "</conversation-checkpoint>"].join("\n");
}

export const checkpointMessage = (compaction: Compaction): ModelMessage => ({ role: "user", content: checkpointText(compaction) });
const textOf = (message: ModelMessage) => (typeof message.content === "string" ? message.content : message.content.map((part) => (part.type === "text" ? part.text : "")).join(""));
export const isCheckpoint = (message: ModelMessage | undefined) => message?.role === "user" && textOf(message).startsWith(CHECKPOINT);
/** How many messages at the end are the user's to answer, which stay after a summary. */
export const pending = (messages: ModelMessage[]) => messages.length - 1 - messages.map((m) => m.role === "user" && !isCheckpoint(m)).lastIndexOf(false);
/** Whether there's more than a summary to compact, before the user's messages at the end. */
export const hasHistory = (messages: ModelMessage[]) => messages.slice(0, messages.length - pending(messages)).some((m) => !isCheckpoint(m));

/** About how many tokens text is: a token is about four characters. */
export const estimate = (text: string) => Math.ceil(text.length / 4);
export const estimateMessages = (messages: ModelMessage[]) => estimate(JSON.stringify(messages));
/** How full a window may get before its chat's compacted. */
export const ceiling = (window: number) => window - Math.max(Math.floor(window * RESERVE_SHARE), window >= 4 * RESERVE_MIN ? RESERVE_MIN : 0);
/** The most a summary request sent as the chat is (past the ceiling, so it's sent unchanged). */
export const summaryRoom = (window: number) => Math.max(0, window - RESERVE_MIN);

/** An error's words as a provider gives them: its message and its response's body. */
export function errorWords(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return `${error.message} ${"responseBody" in error && typeof error.responseBody === "string" ? error.responseBody : ""}`;
}

export const isOverflow = (error: unknown) =>
  /prompt is too long|context[_ ](?:length|size)|context window|maximum context|too many (input )?tokens|input is too long|exceeds? the (model'?s )?(maximum )?context|request too large/i.test(errorWords(error));

const clip = (text: string) => (text.length <= 2 * CLIP ? text : `${text.slice(0, CLIP)}\n[…]\n${text.slice(-CLIP)}`);

/** How far a message is shortened, as the chat's sent as text: 0 whole; 1 tool outputs cut; 2 tool outputs left out and tool inputs cut; 3 only the user's words, cut; 4 left out. */
type Level = 0 | 1 | 2 | 3 | 4;

/** A tool's output as a line: a result's truncated, an error's whole; either cut at level 1. */
function outputLine(output: ToolResultPart["output"], level: Level): string {
  const error = output.type === "error-text" || output.type === "error-json" || output.type === "execution-denied";
  const value = "value" in output ? output.value : output;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- JSON.stringify returns undefined for undefined, whatever its type says
  let text = typeof value === "string" ? value : (JSON.stringify(value) ?? "");
  if (output.type === "content") text = output.value.map((item) => (item.type === "text" ? item.text : `[Attached ${("mediaType" in item && item.mediaType) || "file"}]`)).join("\n");
  let shown = level >= 1 ? clip(text) : text;
  if (level === 0 && !error && text.length > TOOL_OUTPUT_MAX_CHARS) shown = `${text.slice(0, TOOL_OUTPUT_MAX_CHARS)}\n[truncated]`;
  return `[${error ? "Tool error" : "Tool result"}]: ${shown}`;
}

function messageToText(message: ModelMessage, level: Level = 0): string {
  if (message.role === "system" || level === 4 || isCheckpoint(message) || (level >= 3 && message.role !== "user")) return "";
  const said = (text: string) => (text ? [`[${message.role === "user" ? "User" : "Assistant"}]: ${level >= 3 ? clip(text) : text}`] : []);
  if (typeof message.content === "string") return said(message.content).join("");
  return message.content
    .flatMap((part) => {
      if (part.type === "text") return said(part.text);
      if (level >= 3) return [];
      if (part.type === "file") return [`[Attached ${part.mediaType}: ${part.filename || "inline attachment"}]`];
      if (part.type === "image") return [`[Attached ${part.mediaType ?? "image"}: inline attachment]`];
      if (part.type === "tool-call") {
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- JSON.stringify returns undefined for undefined, whatever its type says
        const input = JSON.stringify(part.input) ?? "";
        return [`[Assistant tool call]: ${part.toolName}(${level >= 2 ? clip(input) : input})`];
      }
      return part.type === "tool-result" && level < 2 ? [outputLine(part.output, level)] : [];
    })
    .join("\n");
}

/** The newest messages within what's kept (keepOf), as text; all of them fitting, only the latest exchange (none if it's the only one, unless the summary before kept some). */
export function recentText(messages: ModelMessage[], previousKept: boolean, window: number | null): string {
  const keep = keepOf(window);
  const texts = messages.flatMap((message) => {
    const text = messageToText(message);
    return text ? [{ user: message.role === "user", text }] : [];
  });
  // The oldest that still fits, each message a token more for what's between them.
  let total = 0;
  let start = texts.length;
  for (const { text } of [...texts].reverse()) {
    if (total + estimate(text) + 1 > keep) break;
    total += estimate(text) + 1;
    start--;
  }
  const latestUser = texts.map((t) => t.user).lastIndexOf(true);
  if (start === 0 && latestUser > 0) start = latestUser;
  else if (start === 0 && !previousKept) start = texts.length;
  return texts.slice(start).map((t) => t.text).join("\n\n");
}

/** The chat as text, its oldest messages shortened as far as they must be to fit `budget` (the summary it goes on from, whole). */
function transcript(messages: ModelMessage[], budget: number): string {
  const levels: Level[] = messages.map(() => 0);
  const text = () => messages.map((m, i) => (isCheckpoint(m) ? textOf(m) : messageToText(m, levels[i]))).filter(Boolean).join("\n\n");
  for (const level of [1, 2, 3, 4] as const) {
    for (let i = 0; i < messages.length; i++) {
      if (estimate(text()) <= budget) return text();
      levels[i] = level;
    }
  }
  return text();
}

/**
 * The model's summary of `messages`: the chat as it is, then what to write; or (`asText`, or too long for `budget`) the chat as
 * text, shortened to fit, with no tools, which it calls none of and a small window has no room for; refused as too long all the
 * same, shortened more. Sent as it is, tools are offered as for a reply, so the request starts as a reply's does and its provider reads the
 * chat from its prompt cache, but none is run: a call to one ends the answer. Nor are they barred (a tool choice of "none"):
 * Anthropic reads none of a request's cached messages for a choice other than the reply's, so it's told in words; only if all
 * it gives twice is a call are tools barred, the chat paid for in full.
 */
export async function summarize(o: { model: LanguageModel; system: string; tools: ToolSet; messages: ModelMessage[]; update: boolean; budget: number; window: number | null; asText: boolean; signal: AbortSignal }): Promise<string> {
  const { streamText } = await import("ai");
  const prompt = summaryPrompt(o.update);
  const whole = [...o.messages, { role: "user" as const, content: prompt }];
  const fits = !o.asText && estimateMessages(whole) + estimate(o.system) <= o.budget;
  const asked: ModelMessage[] = fits ? whole : [{ role: "user", content: `${transcript(o.messages, Math.max(1_000, o.budget - estimate(prompt) - estimate(o.system)))}\n\n${prompt}` }];
  const room = o.window ? Math.max(1_024, Math.min(SUMMARY_OUTPUT, o.window - estimateMessages(asked) - estimate(o.system))) : SUMMARY_OUTPUT;
  const offered: ToolSet = fits ? Object.fromEntries(Object.entries(o.tools).map(([name, { execute: _execute, ...tool }]) => [name, tool])) : {};
  // Failed, its provider's error is its caller's (the reply's, or a summary begun ahead given up): not the SDK's "No output", nor logged.
  const write = async (messages: ModelMessage[], barred = false) => {
    const failed: { error?: Error } = {};
    const result = streamText({ model: o.model, system: o.system, messages, tools: offered, ...(barred && { toolChoice: "none" as const }), providerOptions: SUMMARY, maxOutputTokens: room, abortSignal: o.signal, onError: ({ error }) => void (failed.error ??= error instanceof Error ? error : new Error(String(error))) });
    try {
      return (await result.text).trim();
    } catch (error) {
      throw failed.error ?? error;
    }
  };
  const summary = await write(asked).catch((error: unknown) => {
    if (o.budget < SUMMARY_LEAST || !isOverflow(error)) throw error;
    return null;
  });
  if (summary === null) return summarize({ ...o, asText: true, budget: Math.floor(o.budget * SHRINK) });
  if (summary.split("\n").some((line) => HEADINGS.includes(line.trim()))) return summary;
  // Once more, told so, if it didn't fill in the template (or only called a tool: that call isn't sent back).
  const again = await write([...asked, ...(summary ? [{ role: "assistant" as const, content: summary }] : []), { role: "user", content: NUDGE }]);
  return again || summary || (await write(asked, true));
}

const isCompaction = (data: unknown): data is Compaction => typeof data === "object" && data !== null && "summary" in data && typeof data.summary === "string" && "kept" in data && typeof data.kept === "number";

/** The chat from its latest compaction on: that compaction, and the messages after it, the user's it went on from first. */
function sinceLatest(messages: UIMessage[]): { compaction: Compaction | null; after: UIMessage[] } {
  for (const [i, m] of [...messages.entries()].reverse()) {
    const at = m.parts.map((part) => part.type === "data-compaction" && isCompaction("data" in part ? part.data : null)).lastIndexOf(true);
    const part = m.parts[at];
    const data = part && "data" in part ? part.data : null;
    if (!isCompaction(data)) continue;
    const rest = m.parts.slice(at + 1);
    return { compaction: data, after: [...messages.slice(Math.max(0, i - data.kept), i), ...(rest.some((p) => p.type !== "step-start") ? [{ ...m, parts: rest }] : []), ...messages.slice(i + 1)] };
  }
  return { compaction: null, after: messages };
}

/** What a model or an agent is told of a call its reply was cut off in (by a quit or a crash) that never ended. */
export const CUT_SHORT = "This was cut off before it finished, so it may or may not have done what it does. Check before you do it again.";

type Part = UIMessage["parts"][number];
const unfinished = (part: Part): part is Extract<Part, { toolCallId: string; state: "input-available" }> => "toolCallId" in part && part.state === "input-available";

/**
 * A reply as its model's told of it: a call it was cut off in, left unfinished, ends saying it may have done what it does, never
 * left out as if it had never been made, which it could then make again (a message sent twice). Its chat keeps it as it was.
 */
function cutShort(m: UIMessage): UIMessage {
  if (m.role !== "assistant" || !m.parts.some(unfinished)) return m;
  return { ...m, parts: m.parts.map((part): Part => (unfinished(part) ? { ...part, state: "output-error", errorText: CUT_SHORT } : part)) };
}

/** The chat as the model's sent it: its latest compaction's summary in place of the chat before it. */
export async function fromLatest(history: UIMessage[], tools: ToolSet) {
  const { convertToModelMessages } = await import("ai");
  const { compaction, after } = sinceLatest(history);
  const converted = await convertToModelMessages(after.map(cutShort), { tools, ignoreIncompleteToolCalls: true });
  return { compaction, after, messages: compaction ? [checkpointMessage(compaction), ...converted] : converted };
}

/**
 * The chat compacted now, as near its model's window as it can be: the user's /compact; or, sent with its replies' tools (as
 * their requests start, so it reads the chat from the prompt cache), one left idle (compactor.ts's compactIdle).
 */
export async function compactNow(o: { model: LanguageModel; system: string; tools?: ToolSet; history: UIMessage[]; window: number | null }): Promise<Compaction> {
  const tools = o.tools ?? {};
  const { compaction, messages } = await fromLatest(o.history, tools);
  if (!hasHistory(messages)) throw new Error("Nothing to compact yet.");
  const window = o.window ?? UNKNOWN_WINDOW;
  const budget = Math.max(ceiling(window), summaryRoom(window));
  const summary = await summarize({ ...o, tools, messages, update: compaction !== null, budget, asText: false, signal: new AbortController().signal });
  return { summary, recent: recentText(messages.slice(compaction ? 1 : 0), !!compaction?.recent, o.window), kept: 0 };
}
