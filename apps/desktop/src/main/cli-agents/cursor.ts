import { z } from "zod";
import type { Described, ToolCall } from "./acp-calls";
import { calledTool } from "./bridge";
import type { AgentTurn } from "./types";

// Cursor can report a broken stream as the last paragraph of an otherwise successful ACP answer.
const INTERRUPTIONS = ["Error: v: WritableIterable is closed", "Error: RetriableError: WritableIterable is closed"];
const EndTurn = z.object({ stopReason: z.literal("end_turn") });

/** Hold only a possible diagnostic, at the very start or after a blank line. Even the two newlines can arrive apart. */
function pending(text: string, first: boolean): string {
  const at = text.lastIndexOf("\n\n");
  const paragraph = at < 0 ? text : text.slice(at + 2);
  if ((first || at >= 0) && INTERRUPTIONS.some((error) => error.startsWith(paragraph))) return text.slice(Math.max(0, at));
  return text.endsWith("\n") ? "\n" : "";
}

/** An MCP tool's call as Cursor first says one, its model still writing it: which tool isn't said yet. */
export const unnamed = (call: ToolCall) => call.status === "pending" && call.title === "MCP: tool";

const McpInput = z.object({ providerIdentifier: z.string(), toolName: z.string(), args: z.record(z.string(), z.unknown()).catch({}) });
/** Its server and tool, as it's said in its input; asking to make it, in its title ("void-web_fetch: web_fetch"). None, a call of Cursor's own tools. */
export function mcpCall(call: ToolCall): Described | null {
  const said = McpInput.safeParse(call.rawInput);
  if (said.success) return { name: said.data.toolName, server: said.data.providerIdentifier, input: said.data.args };
  const [, server, name] = /^([\w.-]+?)-([\w.-]+): \2$/.exec(call.title ?? "") ?? [];
  return server && name ? { name, server, input: {} } : null;
}

export class CursorReply {
  private held = "";
  private said = false;
  private worked = false;

  constructor(private readonly turn: AgentTurn) {}

  text(delta: string): void {
    const text = this.held + delta;
    this.held = pending(text, !this.said);
    this.emit(text.slice(0, text.length - this.held.length));
  }

  private emit(delta: string): void {
    if (!delta) return;
    this.said = true;
    this.turn.emit({ type: "text", delta });
  }

  /** At a text boundary, only a complete diagnostic can stay withheld. */
  private flush(): void {
    if (INTERRUPTIONS.includes(this.held.trimStart())) return;
    this.emit(this.held);
    this.held = "";
  }

  /** A tool, permission request or non-text answer. Never replay it, even if no text came with it. */
  activity(): void {
    this.flush();
    this.worked = true;
    this.said = false;
  }

  /** Only after the prompt succeeds, and only if the diagnostic was all we got, try that same prompt once more. */
  async prompt<T>(send: () => Promise<T>): Promise<T | undefined> {
    let retried = false;
    while (!this.turn.signal.aborted) {
      const result = await send().finally(() => this.flush());
      if (!this.held) return result;
      if (retried || this.said || this.worked || calledTool(this.turn.mcp) || !EndTurn.safeParse(result).success) {
        throw new Error("Cursor’s connection was interrupted. Please try again.");
      }
      this.held = "";
      retried = true;
    }
    return undefined;
  }
}
