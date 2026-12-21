import { z } from "zod";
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
  async prompt(send: () => Promise<unknown>): Promise<void> {
    let retried = false;
    while (!this.turn.signal.aborted) {
      const result = await send().finally(() => this.flush());
      if (!this.held) return;
      if (retried || this.said || this.worked || calledTool(this.turn.mcp) || !EndTurn.safeParse(result).success) {
        throw new Error("Cursor’s connection was interrupted. Please try again.");
      }
      this.held = "";
      retried = true;
    }
  }
}
