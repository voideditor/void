import type { WebContents } from "electron";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { parseKeys, type Combo, type Key } from "./browserKeys";
import { timeLimited } from "./timeLimit";

/**
 * A browser tab's page through Chrome's DevTools protocol (Electron's debugger): input as the page gets a person's, its
 * network requests, scripts run as the console runs them, and files given to its file inputs.
 */

const COMMAND_MS = 15_000;
const KEPT_REQUESTS = 500;
const BODIES_KEPT = 10_000_000;
const DRAG_STEPS = 10;
const FRAME_MS = 16;

export interface Point {
  x: number;
  y: number;
}
export type Button = "left" | "right" | "middle";
const BUTTON_BITS: Record<Button, number> = { left: 1, right: 2, middle: 4 };
/** A mouse event's button (held, while moving), its click's count, and the keys held. */
interface Pressing {
  button?: Button | "none";
  clickCount?: number;
  modifiers?: number;
}

export interface Request {
  id: string;
  method: string;
  url: string;
  type: string;
  status: number | null;
  /** Bytes as sent, once it's all come. */
  size: number | null;
  failed: string | null;
}

const Sent = z.object({ requestId: z.string(), request: z.object({ url: z.string(), method: z.string() }), type: z.string().optional() });
const Received = z.object({ requestId: z.string(), response: z.object({ status: z.number() }) });
const Finished = z.object({ requestId: z.string(), encodedDataLength: z.number() });
const Failed = z.object({ requestId: z.string(), errorText: z.string() });
const Intercepted = z.object({ data: z.unknown() });
const Evaluated = z.object({
  result: z.object({ type: z.string(), value: z.unknown().optional(), unserializableValue: z.string().optional(), description: z.string().optional(), objectId: z.string().optional() }),
  exceptionDetails: z.object({ text: z.string(), exception: z.object({ description: z.string().optional() }).optional() }).optional(),
});
const Body = z.object({ body: z.string(), base64Encoded: z.boolean() });
const Any = z.unknown();

/** What the page answers, or an error once it's had COMMAND_MS to: held up, it may never. */
export const answered = <T>(work: (late: AbortSignal) => PromiseLike<T>): Promise<T> =>
  timeLimited(COMMAND_MS, `The page timed out after ${COMMAND_MS / 1000} s: a dialog may be open in it, or it may be busy, or still loading.`, work);

export class Cdp {
  /** The page's requests since it last loaded, oldest first. */
  readonly requests = new Map<string, Request>();
  /** What a drag that's under way carries, as the page started it (an HTML drag and drop). */
  private dragged: unknown = null;

  constructor(private readonly wc: WebContents) {
    wc.debugger.on("message", (_event, method: string, params: unknown) => this.heard(method, params));
    wc.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) this.requests.clear();
    });
    // From the start, so the first page's requests are seen.
    void this.ready().catch(() => {});
  }

  /** Attached (again, if something detached it), with the page's requests watched: 10 MB of their responses kept, at most. */
  private async ready(): Promise<void> {
    if (this.wc.debugger.isAttached()) return;
    this.wc.debugger.attach("1.3");
    await this.wc.debugger.sendCommand("Network.enable", { maxTotalBufferSize: BODIES_KEPT, maxResourceBufferSize: BODIES_KEPT / 2 });
  }

  async send<T>(method: string, params: object, schema: z.ZodType<T>): Promise<T> {
    // Never sent once it's too late (attaching took that long): the call's failed by then, and its page may be another.
    const answer: unknown = await answered((late) => this.ready().then(() => {
      late.throwIfAborted();
      return this.wc.debugger.sendCommand(method, params);
    }));
    return schema.parse(answer);
  }

  /** An event about a request that's been sent: `change` gives what it says of it. */
  private readonly later =
    <T extends { requestId: string }>(schema: z.ZodType<T>, change: (event: T) => Partial<Request>) =>
    (params: unknown) => {
      const event = schema.safeParse(params).data;
      const request = event && this.requests.get(event.requestId);
      if (event && request) Object.assign(request, change(event));
    };

  /** What the page's events change: its requests, and a drag it started. */
  private readonly handlers: Record<string, (params: unknown) => void> = {
    "Network.requestWillBeSent": (params) => {
      const sent = Sent.safeParse(params).data;
      if (!sent) return;
      // A redirect's next leg has the same id: it takes the first's place.
      this.requests.delete(sent.requestId);
      this.requests.set(sent.requestId, { id: sent.requestId, method: sent.request.method, url: sent.request.url, type: sent.type ?? "Other", status: null, size: null, failed: null });
      if (this.requests.size > KEPT_REQUESTS) this.requests.delete(this.requests.keys().next().value ?? "");
    },
    "Network.responseReceived": this.later(Received, (got) => ({ status: got.response.status })),
    "Network.loadingFinished": this.later(Finished, (done) => ({ size: done.encodedDataLength })),
    "Network.loadingFailed": this.later(Failed, (failed) => ({ failed: failed.errorText })),
    "Input.dragIntercepted": (params) => {
      this.dragged = Intercepted.safeParse(params).data?.data ?? null;
    },
  };

  private heard(method: string, params: unknown): void {
    this.handlers[method]?.(params);
  }

  private async mouse(type: "mouseMoved" | "mousePressed" | "mouseReleased", at: Point, { button = "none", clickCount = 0, modifiers = 0 }: Pressing = {}) {
    const buttons = type === "mouseReleased" || button === "none" ? 0 : BUTTON_BITS[button];
    await this.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button, buttons, clickCount, modifiers }, Any);
  }

  async hover(at: Point): Promise<void> {
    await this.mouse("mouseMoved", at);
  }

  /** Over it, then pressed and let go: twice for a double click, three times for a triple one. */
  async click(at: Point, { button = "left", clicks = 1, modifiers = 0 }: { button?: Button; clicks?: number; modifiers?: number }): Promise<void> {
    await this.mouse("mouseMoved", at, { modifiers });
    for (let clickCount = 1; clickCount <= clicks; clickCount++) {
      await this.mouse("mousePressed", at, { button, clickCount, modifiers });
      await this.mouse("mouseReleased", at, { button, clickCount, modifiers });
    }
  }

  async wheel(at: Point, deltaX: number, deltaY: number): Promise<void> {
    await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX, deltaY }, Any);
  }

  /** Pressed at `from`, moved to `to` and let go; an HTML drag the page starts is dropped there as a person's is. */
  async drag(from: Point, to: Point): Promise<void> {
    this.dragged = null;
    await this.send("Input.setInterceptDrags", { enabled: true }, Any);
    try {
      await this.mouse("mouseMoved", from);
      await this.mouse("mousePressed", from, { button: "left", clickCount: 1 });
      for (let step = 1; step <= DRAG_STEPS; step++) {
        await this.mouse("mouseMoved", { x: from.x + ((to.x - from.x) * step) / DRAG_STEPS, y: from.y + ((to.y - from.y) * step) / DRAG_STEPS }, { button: "left" });
        await sleep(FRAME_MS);
      }
      const data = this.dragged;
      if (data !== null) for (const type of ["dragEnter", "dragOver", "drop"]) await this.send("Input.dispatchDragEvent", { type, x: to.x, y: to.y, data }, Any);
      await this.mouse("mouseReleased", to, { button: "left", clickCount: 1 });
    } finally {
      this.dragged = null;
      await this.send("Input.setInterceptDrags", { enabled: false }, Any).catch(() => {});
    }
  }

  private async key(type: "keyDown" | "rawKeyDown" | "keyUp", key: Key, modifiers: number, commands: string[] = []): Promise<void> {
    const text = type === "keyDown" && key.text !== undefined ? { text: key.text, unmodifiedText: key.text } : {};
    const { key: name, code, windowsVirtualKeyCode } = key;
    await this.send("Input.dispatchKeyEvent", { type, modifiers, key: name, code, windowsVirtualKeyCode, ...text, ...(commands.length > 0 && { commands }) }, Any);
  }

  private async combo({ held, key, modifiers, commands }: Combo): Promise<void> {
    for (const k of held) await this.key("rawKeyDown", k, modifiers);
    await this.key(key.text === undefined ? "rawKeyDown" : "keyDown", key, modifiers, commands);
    await this.key("keyUp", key, modifiers);
    for (const k of [...held].reverse()) await this.key("keyUp", k, 0);
  }

  /** Each key in turn ("cmd+a Backspace"), `repeat` times over. */
  async press(keys: string, repeat = 1): Promise<void> {
    const combos = parseKeys(keys);
    for (let i = 0; i < repeat; i++) for (const c of combos) await this.combo(c);
  }

  /** Its pinch undone, as Chrome's ⌘0 undoes it: the page's scale back to 1. */
  async unpinch(): Promise<void> {
    await this.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 }, Any);
  }

  /** Run as the console runs it (top-level await too); its value, as JSON can have it. */
  async evaluate(code: string): Promise<unknown> {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression: code, replMode: true, awaitPromise: true, returnByValue: true, userGesture: true }, Evaluated);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value ?? result.unserializableValue ?? (result.type === "undefined" ? null : (result.description ?? null));
  }

  /** Gives the file input `expression` finds these files (absolute paths), as choosing them would; false if it finds none. */
  async setFiles(expression: string, files: string[]): Promise<boolean> {
    const { result } = await this.send("Runtime.evaluate", { expression, returnByValue: false }, Evaluated);
    if (!result.objectId) return false;
    try {
      await this.send("DOM.setFileInputFiles", { files, objectId: result.objectId }, Any);
    } finally {
      await this.send("Runtime.releaseObject", { objectId: result.objectId }, Any).catch(() => {});
    }
    return true;
  }

  /** A request's response body, as text (a binary one, as base64). */
  async body(id: string): Promise<z.infer<typeof Body>> {
    return this.send("Network.getResponseBody", { requestId: id }, Body);
  }
}
