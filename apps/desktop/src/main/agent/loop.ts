import type { Experimental_Steering as Steering, LanguageModelMiddleware, UIMessage, UIMessageChunk } from "ai";
import { randomUUID } from "node:crypto";
import { savedLog } from "../../shared/specState";
import type { ModelOption, Thread } from "../../shared/types";
import { messageOf } from "../cli-agents/types";
import { compactor, errorWords, estimate, fromLatest, type Prompt } from "../compaction";
import { worktreeChanged } from "../status";
import type { Store } from "../store";
import type { NativeTools, ToolContext } from "./context";
import { createTools, systemPrompt } from "./index";
import { ASK_TEXT_TOOL } from "./user";

/** A reply from a provider's model: the AI SDK's loop, with the chat's tools. */

const MAX_STEPS = 50;
export const NO_IMAGE = "[An image, not sent: this model doesn't take images.]";
export const NO_NATIVE: NativeTools = { textEditor: null, webSearch: null };
/** Models whose provider refused a request's images, while the app runs. */
const textOnly = new Set<string>();

/** A reply's chunks; and, from a provider's model, the cut-off reply they go on from (if any) and the last call's tokens. */
export type Produced = { chunks: ReadableStream<UIMessageChunk>; resumed?: UIMessage | undefined; usage?: () => number | undefined };

/** A text file goes to the model as text: providers take few kinds of file (Anthropic plain text and PDFs, OpenAI PDFs). */
export function fileAsText(part: UIMessage["parts"][number]): UIMessage["parts"][number] {
  if (part.type !== "file" || !part.mediaType.startsWith("text/")) return part;
  const comma = part.url.indexOf(",");
  const data = part.url.slice(comma + 1);
  const text = part.url.slice(0, comma).endsWith(";base64") ? Buffer.from(data, "base64").toString("utf8") : decodeURIComponent(data);
  return { type: "text", text: `<attachment filename="${part.filename ?? ""}">\n${text}\n</attachment>` };
}

// A task's first message with the name typed for it: the agent gets the name first.
export const historyOf = (thread: Thread): UIMessage[] =>
  savedLog(thread.messages).map((m, i) => {
    const title = thread.messages[i]?.title;
    return { ...m, parts: [...(title ? [{ type: "text" as const, text: `${title}\n\n` }] : []), ...m.parts.map(fileAsText)] };
  });

/** A reply cut off partway, up to its last whole step (one whose tool calls have results); none, if it has none. */
function wholeSteps(reply: UIMessage): UIMessage[] {
  const start = reply.parts.map((part) => part.type).lastIndexOf("step-start");
  const whole = reply.parts.slice(start + 1).some((part) => "toolCallId" in part && (part.state === "output-available" || part.state === "output-error"));
  const parts = whole ? reply.parts : reply.parts.slice(0, Math.max(start, 0));
  return parts.some((part) => part.type !== "step-start") ? [{ ...reply, parts }] : [];
}

/** The chat's size as the model last measured it (its last reply since the compaction), and what's come since. */
function measuredSize(thread: Thread, after: UIMessage[]): number | null {
  const usageOf = (m: UIMessage) => (m.role === "assistant" ? thread.messages.find((t) => t.id === m.id)?.usage : undefined);
  const measured = after.flatMap((m, i) => (usageOf(m) === undefined ? [] : [{ usage: usageOf(m) ?? 0, i }])).at(-1);
  return measured ? measured.usage + estimate(JSON.stringify(after.slice(measured.i + 1))) : null;
}

/** Tools Anthropic's and OpenAI's APIs define; their web search runs on their servers, so not for the mock model. */
export async function nativeTools(option: ModelOption, mock: boolean): Promise<NativeTools> {
  if (option.provider === "anthropic") {
    const { anthropic } = await import("@ai-sdk/anthropic");
    return { textEditor: anthropic.tools.textEditor_20250728, webSearch: mock ? null : anthropic.tools.webSearch_20250305({ maxUses: 5 }) };
  }
  if (option.provider === "openai") {
    const { openai } = await import("@ai-sdk/openai");
    return { textEditor: null, webSearch: mock ? null : openai.tools.webSearch({}) };
  }
  return NO_NATIVE;
}

/** Bedrock's "doesn't support the image field", OpenAI's "image_url is only supported by certain models", and the like. */
function refusesImages(error: unknown): boolean {
  const text = errorWords(error);
  return /\bimage/i.test(text) && /(?:doesn't|does not|not) support|unsupported|only supported|not allowed|remove (?:the )?image/i.test(text);
}

const NOTE = { type: "text" as const, text: NO_IMAGE };
export const isImage = (part: object) => "mediaType" in part && typeof part.mediaType === "string" && part.mediaType.startsWith("image");
export type ToolResult = Extract<Extract<Prompt[number], { role: "tool" }>["content"][number], { type: "tool-result" }>;
const imageAsNote = <P extends object>(part: P): P | typeof NOTE => (isImage(part) ? NOTE : part);
const resultWithoutImages = (part: ToolResult): ToolResult => (part.output.type === "content" ? { ...part, output: { ...part.output, value: part.output.value.map(imageAsNote) } } : part);

function withoutImages(prompt: Prompt): Prompt {
  return prompt.map((message) => {
    switch (message.role) {
      case "system":
        return message;
      case "user":
        return { ...message, content: message.content.map(imageAsNote) };
      case "assistant":
        return { ...message, content: message.content.map((part) => (part.type === "tool-result" ? resultWithoutImages(part) : imageAsNote(part))) };
      case "tool":
        return { ...message, content: message.content.map((part) => (part.type === "tool-result" ? resultWithoutImages(part) : part)) };
    }
  });
}

/**
 * Images to a model that takes none, as lines; refused for its images (whatever the catalog says), sent again without them,
 * and so from then on; rejected as too long (`overflow` gives the call to make again), once, the chat's compacted and the call made again.
 */
function retrying(modelId: string, overflow: (error: unknown, prompt: Prompt) => Promise<Prompt | null>): LanguageModelMiddleware {
  return {
    wrapStream: async ({ params, model }) => {
      const send = async (prompt: Prompt) => model.doStream({ ...params, prompt: textOnly.has(modelId) ? withoutImages(prompt) : prompt });
      try {
        return await send(params.prompt).catch((error: unknown) => {
          if (textOnly.has(modelId) || !refusesImages(error)) throw error;
          textOnly.add(modelId);
          return send(params.prompt);
        });
      } catch (error) {
        const prompt = await overflow(error, params.prompt);
        if (!prompt) throw error;
        return await send(prompt);
      }
    },
  };
}

/** A reply being made: its chat as it began, its model and its window, its tools' context, and where its steering goes. */
type ApiTurn = { thread: Thread; option: ModelOption; window: number | null; ctx: ToolContext; store: Store; reply: { steering: Steering | null } };

/** The AI SDK's loop: the chat from its latest compaction, steered between steps, compacted as it nears the window. */
export async function apiChunks({ thread, option, window, ctx, store, reply }: ApiTurn): Promise<Produced> {
  const { experimental_createSteering, stepCountIs, streamText, toUIMessageStream, wrapLanguageModel } = await import("ai");
  const tools = createTools(ctx, store);
  const history = historyOf(thread);
  // A retry goes on from the reply cut off: from its last whole step, for the model.
  const last = history.at(-1);
  const resumed = last?.role === "assistant" ? last : undefined;
  const { compaction, after, messages } = await fromLatest(resumed ? [...history.slice(0, -1), ...wholeSteps(resumed)] : history, tools);
  const system = systemPrompt(ctx);
  const startSize = () => measuredSize(thread, after) ?? estimate(JSON.stringify(messages)) + estimate(system) + estimate(JSON.stringify(Object.keys(tools)));
  // A compaction shows as it starts (Compacting), once the reply's begun: its message is there to hold it.
  let tell: ((chunk: UIMessageChunk) => void) | null = null;
  const early: UIMessageChunk[] = [];
  const onStart = (id: string) => {
    const chunk: UIMessageChunk = { type: "data-compaction", id, data: { compacting: true } };
    if (tell) tell(chunk);
    else early.push(chunk);
  };
  const compactions = compactor({ model: ctx.model, system, tools, window, signal: ctx.signal, latest: compaction, startSize, onStart });
  const steering = experimental_createSteering();
  reply.steering = steering;
  let usage: number | undefined;
  const result = streamText({
    model: wrapLanguageModel({ model: ctx.model, middleware: retrying(option.id, compactions.overflow) }),
    system,
    messages,
    prepareStep: compactions.prepareStep,
    tools,
    // A reply ends once it says it waits on the user; a spec's goes on with the other items.
    stopWhen: [stepCountIs(MAX_STEPS), ({ steps }) => !ctx.spec && !!steps.at(-1)?.toolResults.some((r) => r.toolName === ASK_TEXT_TOOL)],
    experimental_steering: steering,
    onStepFinish: ({ toolCalls, usage: used }) => {
      if (ctx.cwd && toolCalls.length > 0) worktreeChanged(ctx.cwd);
      usage = (used.inputTokens ?? 0) + (used.outputTokens ?? 0) || undefined;
    },
    abortSignal: ctx.signal,
    // Claude models other than Haiku hand turns their safety classifiers decline to a fallback model.
    ...(option.provider === "anthropic" && option.id !== "claude-haiku-5-5" && { providerOptions: { anthropic: { fallbacks: "default" } } }),
  });
  let step = 0;
  const chunks = toUIMessageStream({
    stream: result.stream,
    generateMessageId: randomUUID,
    sendReasoning: false,
    onError: messageOf,
    ...(resumed && { originalMessages: [resumed] }),
    messageMetadata: ({ part }) => (part.type === "start" ? { from: thread.messages.length, ...(resumed && { resumes: true }) } : undefined),
  }).pipeThrough(
    // A compaction, made, shows before the step it was made for, after the steering it took in (the part that said it was
    // going, shown as it began, is before that): a part of its own, that one cleared, so the chat's read back as it was sent.
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        const made = chunk.type === "start-step" ? compactions.made.get(step++) : undefined;
        if (made) {
          controller.enqueue({ type: "data-compaction", id: made.wait, data: {} });
          controller.enqueue({ type: "data-compaction", id: made.id, data: made.data });
        }
        controller.enqueue(chunk);
        if (chunk.type === "start" && !tell) {
          tell = (going) => {
            try {
              controller.enqueue(going);
            } catch {
              // The reply's over (stopped): nothing to show it in.
            }
          };
          for (const going of early.splice(0)) tell(going);
        }
      },
    }),
  );
  return { chunks, resumed, usage: () => usage };
}
