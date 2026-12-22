import type { Experimental_Steering as Steering, LanguageModelMiddleware, ModelMessage, streamText, ToolSet, UIMessage, UIMessageChunk, wrapLanguageModel } from "ai";
import { randomUUID } from "node:crypto";
import { messageOf } from "../cli-agents/types";
import { errorWords, type Prompt } from "../compaction";
import type { Compactor } from "../compactor";

/**
 * A reply's chunks from the AI SDK's loop: its model's calls made again where they can be (unsupported media left out, the chat
 * compacted), compacted as it nears its window, its compactions' parts in place (compactor.ts).
 */

export const NO_IMAGE = "[This model can't view the image inline. Use read_attachment to list and read files the user attached.]";
const NO_PDF = "[This model can't view the PDF inline. Use read_attachment to list and read files the user attached.]";
type Media = "image" | "pdf";
/** Remember each provider refusal separately so an unsupported PDF doesn't hide images. */
const refused = new Map<string, Set<Media>>();

/** Bedrock's "doesn't support the image field", OpenAI's "image_url is only supported by certain models", and the like. */
function refusedMedia(error: unknown): Media | null {
  const text = errorWords(error);
  if (!/(?:doesn't|does not|not) support|unsupported|only supported|not allowed|remove (?:the )?(?:image|document|file)/i.test(text)) return null;
  if (/\bpdf|\bdocument|non-image file/i.test(text)) return "pdf";
  if (/\bimage/i.test(text)) return "image";
  return /\bfile (?:part|input|type)|\binput_file/i.test(text) ? "pdf" : null;
}

export const isImage = (part: object) => "mediaType" in part && typeof part.mediaType === "string" && part.mediaType.startsWith("image");
export type ToolResult = Extract<Extract<Prompt[number], { role: "tool" }>["content"][number], { type: "tool-result" }>;

function withoutMedia(prompt: Prompt, skip: Set<Media>): Prompt {
  if (!skip.size) return prompt;
  const asNote = <P extends object>(part: P) => {
    if (skip.has("image") && isImage(part)) return { type: "text" as const, text: NO_IMAGE };
    if (skip.has("pdf") && "mediaType" in part && part.mediaType === "application/pdf") return { type: "text" as const, text: NO_PDF };
    return part;
  };
  const result = (part: ToolResult): ToolResult => (part.output.type === "content" ? { ...part, output: { ...part.output, value: part.output.value.map(asNote) } } : part);
  return prompt.map((message) => {
    switch (message.role) {
      case "system":
        return message;
      case "user":
        return { ...message, content: message.content.map(asNote) };
      case "assistant":
        return { ...message, content: message.content.map((part) => (part.type === "tool-result" ? result(part) : asNote(part))) };
      case "tool":
        return { ...message, content: message.content.map((part) => (part.type === "tool-result" ? result(part) : part)) };
    }
  });
}

/**
 * Retry once per refused media type. A prompt rejected as too long gets one more try after compaction.
 */
function retrying(modelId: string, overflow: (error: unknown, prompt: Prompt) => Promise<Prompt | null>): LanguageModelMiddleware {
  return {
    wrapStream: async ({ params, model }) => {
      const skip = refused.get(modelId) ?? new Set<Media>();
      const send = async (prompt: Prompt) => model.doStream({ ...params, prompt: withoutMedia(prompt, skip) });
      for (;;) {
        try {
          return await send(params.prompt);
        } catch (error) {
          const kind = refusedMedia(error);
          if (kind && !skip.has(kind)) {
            skip.add(kind);
            refused.set(modelId, skip);
            continue;
          }
          const prompt = await overflow(error, params.prompt);
          if (!prompt) throw error;
          return send(prompt);
        }
      }
    },
  };
}

type StreamOptions = Parameters<typeof streamText>[0];

/** A reply's model (and its ID), system prompt, messages and tools; its compactions, steering and when it stops; and the chat's messages before it. */
export type ReplyCall = {
  model: Parameters<typeof wrapLanguageModel>[0]["model"];
  modelId: string;
  system: string;
  messages: ModelMessage[];
  tools: ToolSet;
  compactions: Compactor;
  steering: Steering;
  stopWhen: NonNullable<StreamOptions["stopWhen"]>;
  onStepFinish?: NonNullable<StreamOptions["onStepFinish"]>;
  signal: AbortSignal;
  /** Called as its provider starts to answer. */
  begun?: (() => void) | undefined;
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
    // A step's start comes with the first of its answer, not as it's asked for.
    onChunk: ({ chunk }) => {
      if (chunk.type === "start-step") o.begun?.();
    },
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
