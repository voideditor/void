import { z } from "zod";
import { SAID_NO } from "../../shared/saidNo";
import { asText } from "../json";
import type { Call, Outcome, SearchLink } from "./types";

/** Codex's calls, as its app-server says them (codex.ts), and how each ended: a command, an MCP tool, its web search. */

export const Command = z.object({ type: z.literal("commandExecution"), id: z.string(), command: z.string(), status: z.string(), aggregatedOutput: z.string().nullish(), exitCode: z.number().nullish() });

export function commandOutcome(item: z.infer<typeof Command>): Outcome {
  if (item.status === "declined") return { output: SAID_NO.commandNotAllowed, error: true };
  return { output: item.aggregatedOutput ?? "", error: item.status !== "completed" || (item.exitCode ?? 0) !== 0 };
}

const McpResult = z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })).default([]), structuredContent: z.unknown().optional(), isError: z.boolean().optional() });
export const McpCall = z.object({ type: z.literal("mcpToolCall"), id: z.string(), server: z.string(), tool: z.string(), status: z.string(), arguments: z.unknown().optional(), result: McpResult.nullish(), error: z.object({ message: z.string() }).nullish() });

/** What an MCP tool call gave back: its error, its structured content, or its text. */
export function mcpOutcome(item: z.infer<typeof McpCall>): Outcome {
  if (item.error) return { output: item.error.message, error: true };
  const result = item.result;
  const structured = result?.structuredContent ?? null;
  const output = structured === null ? (result?.content ?? []).map((c) => c.text ?? "").join("\n") : asText(structured);
  return { output, error: item.status === "failed" || result?.isError === true };
}

const Link = z.object({ title: z.string(), url: z.string() });
/**
 * Its web search: a search, or a page it read with the same tool, by its address (`action`'s `url`, where it was given one). Which
 * it is, its words and what it found come only as it ends.
 */
export const WebSearch = z.object({ type: z.literal("webSearch"), id: z.string(), query: z.string().nullish(), action: z.object({ url: z.string().nullish() }).nullish().catch(null), results: z.array(z.unknown()).nullish().catch(null) });
type WebSearch = z.infer<typeof WebSearch>;

const linksIn = ({ results }: WebSearch): SearchLink[] => (results ?? []).flatMap((found) => Link.safeParse(found).data ?? []);

/** The page it read: the one its action names; or, opened from its last search's results, the one thing found, for no words. */
function pageOf(item: WebSearch): string | null {
  if (item.action?.url) return item.action.url;
  const [page, ...more] = linksIn(item);
  return page && more.length === 0 && !item.query ? page.url : null;
}

/** As a chat has it: a page read, or a search, with its words once they're known. */
export function webCall(item: WebSearch): Call {
  const page = pageOf(item);
  if (page) return { name: "web_fetch", server: null, input: { url: page } };
  return { name: "web_search", server: null, input: item.query ? { query: item.query } : {} };
}

/** A search's links to what it found. */
export function webOutcome(item: WebSearch): Outcome {
  const links = pageOf(item) ? [] : linksIn(item);
  return { output: links.length ? links : "Done.", error: false };
}
