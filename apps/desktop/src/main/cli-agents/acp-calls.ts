import { z } from "zod";
import { asText, parseAs } from "../json";
import type { Call } from "./types";

/** A coding agent's own tool calls, as ACP has them (acp.ts): what each is, asks and gives back, in the app's words. */

/** What the user's asked to allow, by the kind of the agent's own call. */
const ASKS = new Map([["execute", "Run command"], ["edit", "Edit files"], ["delete", "Edit files"], ["move", "Edit files"]]);
export const Text = z.object({ type: z.string(), text: z.string().optional() });
export const ToolCall = z.object({
  toolCallId: z.string(), name: z.string().optional(), title: z.string().optional(), kind: z.string().optional(), status: z.string().optional(),
  rawInput: z.unknown().optional(), args: z.unknown().optional(), rawOutput: z.unknown().optional(),
  // A "diff" part: an edit's file, as it was (none, a new one) and as it is now.
  content: z.array(z.object({ type: z.string(), content: Text.optional(), path: z.string().optional(), oldText: z.string().nullish().catch(null), newText: z.string().optional().catch((): undefined => {}) })).nullish(),
});
export type ToolCall = z.infer<typeof ToolCall>;
const Fields = z.record(z.string(), z.unknown()).catch({});
type Fields = z.infer<typeof Fields>;

export type Described = Call & { input: Fields };

const str = (value: unknown) => (typeof value === "string" ? value : "");
/** Antigravity names the tool; others' titles do ("Run mcp_void_run_tests"). */
const toolName = (call: ToolCall) => call.name ?? /^Run (\S+)$/.exec(call.title ?? "")?.[1] ?? call.title ?? call.kind ?? "tool";

/** An MCP tool's name, all of it: a call's title can be the command it runs, which can begin as one of the app's tools' names do, and those the user isn't asked about. */
const NAME = /^[\w.-]+$/;

/** A call's tool (an MCP tool's without its `mcp_<server>_` prefix, or OpenCode's `<server>_` for the app's, or one called through call_mcp_tool), its server and arguments. */
export function describe(call: ToolCall, mcp: string | null): Described {
  const name = toolName(call);
  const input = Object.fromEntries(Object.entries(Fields.parse(call.rawInput ?? call.args)).filter(([key]) => key !== "toolSummary"));
  if (name === "call_mcp_tool") {
    const args = str(input.Arguments);
    return { name: str(input.ToolName), server: str(input.ServerName), input: parseAs(args || "{}", Fields) ?? { arguments: args } };
  }
  const app = mcp && `${mcp.replace(/[^A-Za-z0-9_]/g, "_")}_`;
  const ours = app && NAME.test(name) && [`mcp_${app}`, app].find((prefix) => name.startsWith(prefix));
  if (ours) return { name: name.slice(ours.length), server: mcp, input };
  const [, server = null, tool = name] = (NAME.test(name) && /^mcp_([^_]+)_(.+)$/.exec(name)) || [];
  return { name: tool, server, input: { ...input, ...diffsOf(call) } };
}

/** An edit's files as it was and is (its "diff" parts), for its line counts beside its call (renderer/toolLines.ts). */
function diffsOf(call: ToolCall): { diffs?: { path: string; oldText: string; newText: string }[] } {
  const diffs = (call.content ?? []).flatMap((part) => (part.type === "diff" && part.newText !== undefined ? [{ path: part.path ?? "", oldText: part.oldText ?? "", newText: part.newText }] : []));
  return diffs.length ? { diffs } : {};
}

/** What a finished call gave back: its text, else what it did to files, else its raw output. */
export function outputOf(call: ToolCall): string {
  const parts = (call.content ?? []).map((part) => (part.type === "diff" && part.path ? `Modified ${part.path}` : (part.content?.text ?? "")));
  return parts.filter(Boolean).join("\n") || asText(call.rawOutput) || (call.status === "failed" ? "Failed." : "Done.");
}

export function askFor(call: ToolCall, described: Described): { tool: string; summary: string } {
  if (described.server) return { tool: "Use tool", summary: `${described.server}: ${described.name}` };
  return { tool: ASKS.get(call.kind ?? "") ?? described.name, summary: str(described.input.CommandLine) || (call.title ?? described.name) };
}

export const failed = (call: ToolCall) => {
  const exit = Fields.parse(call.rawOutput).exit_code;
  return call.status === "failed" || (typeof exit === "number" && exit !== 0);
};
