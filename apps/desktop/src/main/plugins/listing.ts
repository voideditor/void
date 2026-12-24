import type { ListToolsResult } from "@ai-sdk/mcp";
import type { Tool } from "ai";
import { z } from "zod";

/**
 * Which plugins' tools the AI's given with every request, and what it gets of the others' as it looks them up (use_plugin). Every
 * plugin's went with every request before: two thirds of what a chat started with, and 8 chats in 313 used one (Dec 24).
 */

export type Definition = ListToolsResult["tools"][number];
type ModelOutput = Awaited<ReturnType<NonNullable<Tool["toModelOutput"]>>>;

/** A plugin's tools go with every request while they're this short in all, in characters. With more, only its name does. */
const SENT_CHARS = 4_000;
/** A lookup gives each tool whole up to this many in all, and a line about each past it: Codex cuts a longer answer (10,000 tokens). */
const LISTED_CHARS = 30_000;
const LINE_CHARS = 200;

export const titleOf = (tool: Definition) => tool.title || tool.annotations?.title || tool.name;
/** What the AI's told of a tool: its name, what it does and what it takes. */
export const toldOf = ({ name, description, inputSchema }: Definition) => ({ name, description, inputSchema });
const lengthOf = (tools: Definition[]) => JSON.stringify(tools.map(toldOf)).length;

/** Whether a plugin has more tools than go with every request. */
export const isLarge = (tools: Definition[]) => lengthOf(tools) > SENT_CHARS;

/** A plugin's tools, looked up: each whole; or a line about each, too long for that, to be asked for by name. */
export function listing(tools: Definition[]) {
  if (lengthOf(tools) <= LISTED_CHARS) return { tools: tools.map(toldOf) };
  const line = Math.min(LINE_CHARS, Math.floor(LISTED_CHARS / tools.length / 2));
  return {
    tools: tools.map((t) => ({ name: t.name, description: (t.description?.trim() || titleOf(t)).replace(/\s+/g, " ").slice(0, line) })),
    note: "There are too many to show in full, so that's a line about each. To see what one takes, call use_plugin with its name as tool, and no input.",
  };
}

const Result = z.object({ content: z.array(z.looseObject({ type: z.string() })) });
const Words = z.object({ type: z.literal("text"), text: z.string() });
const Picture = z.object({ type: z.literal("image"), data: z.string(), mimeType: z.string() });

/** What the AI gets of a use_plugin call: a plugin tool's words, and its pictures as pictures, as of one called directly; a lookup, as it is. */
export function modelOutput({ output }: { output: unknown }): ModelOutput {
  const result = Result.safeParse(output);
  if (!result.success) return { type: "text", value: typeof output === "string" ? output : JSON.stringify(output ?? null) };
  const value = result.data.content.map((part) => {
    const picture = Picture.safeParse(part).data;
    if (picture) return { type: "file" as const, mediaType: picture.mimeType, data: { type: "data" as const, data: picture.data } };
    return { type: "text" as const, text: Words.safeParse(part).data?.text ?? JSON.stringify(part) };
  });
  return { type: "content", value };
}
