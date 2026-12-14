import type { Experimental_Steering as Steering, LanguageModelMiddleware, ModelMessage, ToolSet, UIMessage, UIMessageChunk } from "ai";
import { randomUUID } from "node:crypto";
import { messageOf } from "../cli-agents/types";
import { errorWords, type Prompt } from "../compaction";
import type { Compactor } from "../compactor";

/**
 * A reply's chunks from the AI SDK's loop: its model's calls made again where they can be (its images left out, the chat
 * compacted), compacted as it nears its window, its compactions' parts in place (compactor.ts).
 */

export const NO_IMAGE = "[An image, not sent: this model doesn't take images.]";
/** Models whose provider refused a request's images, while the app runs. */
const textOnly = new Set<string>();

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

type StreamOptions = Parameters<typeof import("ai").streamText>[0];

/** A reply's model (and its ID), system prompt, messages and tools; its compactions, steering and when it stops; and the chat's messages before it. */
export type ReplyCall = {
  model: Parameters<typeof import("ai").wrapLanguageModel>[0]["model"];
  modelId: string;
  system: string;
  messages: ModelMessage[];
  tools: ToolSet;
  compactions: Compactor;
  steering: Steering;
  stopWhen: NonNullable<StreamOptions["stopWhen"]>;
  onStepFinish?: NonNullable<StreamOptions["onStepFinish"]>;
  signal: AbortSignal;
  providerOptions?: NonNullable<StreamOptions["providerOptions"]>;
  /** A reply cut off, gone on from. */
  resumed?: UIMessage | undefined;
  from: number;
};

/** The reply's chunks: the AI SDK's loop, compacted as it nears its window, its compactions' parts in place. */
export async function replyChunks(o: ReplyCall): Promise<ReadableStream<UIMessageChunk>> {
  const { streamText, toUIMessageStream, wrapLanguageModel } = await import("ai");
  const result = streamText({
    model: wrapLanguageModel({ model: o.model, middleware: retrying(o.modelId, o.compactions.overflow) }),
    system: o.system,
    messages: o.messages,
    prepareStep: o.compactions.prepareStep,
    tools: o.tools,
    stopWhen: o.stopWhen,
    experimental_steering: o.steering,
    ...(o.onStepFinish && { onStepFinish: o.onStepFinish }),
    abortSignal: o.signal,
    ...(o.providerOptions && { providerOptions: o.providerOptions }),
  });
  const resumed = o.resumed;
  return toUIMessageStream({
    stream: result.stream,
    generateMessageId: randomUUID,
    sendReasoning: false,
    onError: messageOf,
    ...(resumed && { originalMessages: [resumed] }),
    messageMetadata: ({ part }) => (part.type === "start" ? { from: o.from, ...(resumed && { resumes: true }) } : undefined),
  }).pipeThrough(o.compactions.parts());
}
