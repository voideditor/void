import type { AgentEvent, Placement } from "./types";

/**
 * turn/steer acknowledges queuing. Codex may still finish an earlier message, or abandon it
 * mid-word. The matching userMessage is where it actually took the input into its conversation.
 */
export class CodexMessages {
  private readonly waiting = new Map<string, () => void>();
  private readonly closed = new Set<string>();
  private current: { id: string; text: string } | null = null;
  private echoesIds = false;

  constructor(private readonly emit: (event: AgentEvent) => void) {}

  /** Register before writing the request. An echo and its acknowledgement can arrive in one read. */
  queue({ id, place }: Placement): void {
    this.waiting.set(id, place);
  }

  acknowledged(id: string, ok: boolean): boolean | "queued" {
    if (!this.waiting.has(id)) return "queued"; // Already placed by the echo.
    if (ok && this.echoesIds) return "queued";
    // Older servers don't include clientId on the initial userMessage. Place those at acknowledgement.
    this.waiting.delete(id);
    return ok;
  }

  /** Its turn cut: what it hadn't taken by then, it won't. */
  cut(): void {
    this.waiting.clear();
  }

  user(item: { clientId?: string | null | undefined }): void {
    if ("clientId" in item) this.echoesIds = true;
    if (!item.clientId) return;
    const place = this.waiting.get(item.clientId);
    if (!place) return;
    this.waiting.delete(item.clientId);
    this.close(true);
    place();
  }

  delta(id: string, delta: string): void {
    if (!delta || this.closed.has(id)) return;
    if (this.current?.id !== id) {
      this.close(this.waiting.size > 0);
      this.current = { id, text: "" };
    }
    // Track the ID even when the first delta races the steer. Only publish it if Codex finishes it.
    if (this.waiting.size) return;
    this.current.text += delta;
    this.emit({ type: "text", delta });
  }

  /** A completed item is authoritative, including a corrected or unstreamed message. */
  complete(id: string, text: string): void {
    if (this.closed.has(id)) return;
    if (this.current && this.current.id !== id) this.close(this.waiting.size > 0);
    if (this.current && !text.startsWith(this.current.text)) this.close(true);
    const delta = text.slice(this.current?.text.length ?? 0);
    if (delta) this.emit({ type: "text", delta });
    this.closed.add(id);
    if (this.current?.text || delta) this.emit({ type: "text-end" });
    this.current = null;
  }

  /** End each item separately so discarding its partial text never erases a completed paragraph. */
  private close(discard: boolean): void {
    if (!this.current) return;
    this.closed.add(this.current.id);
    if (this.current.text) this.emit(discard ? { type: "text-end", discard: true } : { type: "text-end" });
    this.current = null;
  }
}
