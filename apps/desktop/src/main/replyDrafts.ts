import type { UIMessage } from "ai";
import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { savedPart } from "../shared/compacting";
import { weave } from "../shared/messages";
import type { Message, Thread, UserRequest } from "../shared/types";
import { store } from "./data";
import { anotherInstance } from "./instances";
import { oneAtATime, serialized } from "./layout";
import { migrateDraft } from "./migrateMessages";
import { replies } from "./replies";
import { askedBy, waitsOnUser } from "./requests";
import { isThreadId, readJson, writeJson, type Store } from "./store";
import type { TurnEnd } from "./turnEdits";

// Keep the live message separate. Inserting it into thread.messages during the turn would hide subsequent
// streaming updates and move the boundary between the original conversation and messages sent meanwhile.
const folder = (target: Store) => path.join(target.dir, "reply-drafts");
const fileOf = (target: Store, id: string) => path.join(folder(target), id + ".json");
const report = (error: unknown) => console.error("Couldn't save a reply in progress:", error);

interface Snapshot {
  /** Older snapshots have no marker distinguishing public replies from local commentary. */
  format?: number;
  pid: number;
  conversation: string;
  from: number;
  after: string;
  createdAt: number;
  resumes: boolean;
  message: Pick<UIMessage, "id" | "parts"> | null;
  /** What the reply waits on the user for (requests.ts askedBy): cut off, the chat's left asking it (Thread.asking). */
  asks?: UserRequest[];
}

function snapshot(thread: Thread): Snapshot {
  const last = thread.messages.at(-1);
  return {
    format: 1, pid: process.pid, conversation: thread.conversationId ?? thread.id, from: thread.messages.length, after: last?.id ?? "",
    createdAt: last?.createdAt ?? 0, resumes: false, message: null,
  };
}

// A final save may have made it to disk just before a crash. A retry can even have replaced the
// original assistant message under the same ID. Only user messages may have arrived during this turn.
function stillCurrent(thread: Thread, draft: Snapshot): boolean {
  const last = thread.messages[draft.from - 1];
  return (thread.conversationId ?? thread.id) === draft.conversation &&
    last?.id === draft.after && last.createdAt === draft.createdAt && !thread.messages.slice(draft.from).some((m) => m.role === "assistant");
}

/**
 * How it ended, on its last piece: and what its turn changed in its worktree (turnEdits.ts), if anything; `folded`, the reply
 * before whose edits it carried on, which no longer has them.
 */
type End = { finished: boolean; ranOut: boolean; usage: number | undefined } & Partial<TurnEnd>;

/** The turn's edits on its newest piece; any it carried on (End.folded) off the reply `before` that had them. */
function keepEdits(before: Message[], newest: Message, { edits, folded }: Partial<TurnEnd>): void {
  const carried = folded ? before.find((m) => m.id === folded) : undefined;
  if (carried) delete carried.edits;
  if (edits) newest.edits = edits;
}

/** Save a reply once, splitting it around the messages it took in. Only the last piece has the outcome. */
function applyReply(thread: Thread, draft: Snapshot, end?: End): string | null {
  const { message, from, resumes } = draft;
  if (!message) return null;
  const parts = message.parts.filter(savedPart);
  if (!parts.some((part) => part.type !== "step-start" && part.type !== "steering-message")) return null;
  const now = Date.now();
  const woven = weave(thread.messages.slice(from), parts).map((piece, i): Message => {
    if ("user" in piece) return piece.user;
    const id = i === 0 ? message.id : `${message.id}-${i}`;
    const text = piece.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
    return { id, role: "assistant", text, parts: piece.parts, createdAt: now };
  });
  const newest = [...woven].reverse().find((m) => m.role === "assistant");
  if (!newest) return null;
  if (end?.usage) newest.usage = end.usage;
  if (end?.finished) newest.finished = true;
  if (end?.ranOut) newest.ranOut = true;
  const before = thread.messages.slice(0, resumes ? from - 1 : from);
  if (end) keepEdits(before, newest, end);
  thread.messages = [...before, ...woven];
  thread.updatedAt = now;
  return newest.id;
}

/** Write the first content promptly, then at most twice a second while it changes. Queue only the
 * latest snapshot, and order removal after every write so a completed turn cannot leave a late draft. */
export class ReplyDraft {
  private draft: Snapshot;
  private file: string;
  private write = oneAtATime();
  private timer: NodeJS.Timeout | undefined;
  private closed = false;
  private hasContent = false;
  /** The calls ended as the app quit (endCalls), by ID, and what each ended with: kept so, whatever the reply says after. */
  private ended = new Map<string, unknown>();

  constructor(private target: Store, private thread: Thread) {
    this.draft = snapshot(thread);
    this.file = fileOf(target, thread.id);
    void this.flush().catch(report);
  }

  /** The original prompt, never a later message taken in during this turn. */
  get promptId(): string {
    return this.draft.after;
  }

  update(message: UIMessage, resumes: boolean): void {
    this.draft.message = message;
    this.draft.resumes = resumes;
    if (!this.hasContent) {
      if (!message.parts.some((p) => savedPart(p) && p.type !== "step-start" && p.type !== "steering-message")) return;
      this.hasContent = true;
      void this.flush().catch(report);
    } else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush().catch(report);
      }, 500);
    }
  }

  /**
   * As the app quits: each call under way that says what it ends with if it's stopped (ToolContext.ends: a message's, whether it
   * had left), ended so in what's kept, as a Stop would end it (the user's report: a message sent twice, once Void was back); one
   * waiting on the user left asking (keptAsks.ts).
   */
  endCalls(ends: ReadonlyMap<string, () => unknown> | undefined): void {
    for (const [id, end] of ends ?? []) if (!waitsOnUser(id)) this.ended.set(id, end());
  }

  /** A part as it's kept: a call ended as the app quit, with what it ended with (endCalls). */
  private kept(part: UIMessage["parts"][number]): UIMessage["parts"][number] {
    if (!("toolCallId" in part) || part.state !== "input-available" || !this.ended.has(part.toolCallId)) return part;
    return { ...part, state: "output-available", output: this.ended.get(part.toolCallId) };
  }

  /** Written as it is now, with what it waits on the user for. */
  flush(): Promise<void> {
    return this.write(async () => {
      if (this.closed) return;
      const { message } = this.draft;
      const saved = message && { id: message.id, parts: message.parts.filter(savedPart).map((part) => this.kept(part)) };
      const asks = askedBy(this.thread.id);
      await writeJson(this.file, { ...this.draft, message: saved, ...(asks.length > 0 && { asks }) });
    });
  }

  async finish(end: End): Promise<string | null> {
    const id = await serialized(async () => {
      const thread = await this.target.thread(this.thread.id);
      if (!thread || !stillCurrent(thread, this.draft)) return null;
      const last = applyReply(thread, this.draft, end);
      if (last) await this.target.saveThread(thread);
      return last;
    });
    await this.discard();
    return id;
  }

  discard(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    return this.write(() => rm(this.file, { force: true })).catch(report);
  }
}

/** Quit can also catch a request before it reaches the model, even before the window has answered it. */
export async function flushReplies(target: Store = store): Promise<void> {
  const results = await Promise.allSettled([...replies].map(async ([id, reply]) => {
    if (reply.state === "going" && reply.draft) return reply.draft.flush();
    const thread = await target.thread(id);
    const current = replies.get(id);
    if (!thread || !current) return;
    if (current.state === "going" && current.draft) return current.draft.flush();
    if (thread.messages.at(-1)?.role === "user") await writeJson(fileOf(target, id), snapshot(thread));
  }));
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw new Error("Couldn’t save all replies in progress.", { cause: failed.reason });
}

const isRequest = (value: unknown): value is UserRequest =>
  typeof value === "object" && value !== null && "id" in value && typeof value.id === "string" && "threadId" in value && typeof value.threadId === "string" && "kind" in value && typeof value.kind === "string";

/**
 * Recover before cloud sync, agent reports and queued messages. A turn without words still gets Resume on its original prompt.
 * Never invent a result for a tool that was running when the app quit. One that was asking the user is left asking it, as it was
 * (Thread.asking, keptAsks.ts): never cut off.
 */
async function recover(target: Store, id: string): Promise<void> {
  const file = fileOf(target, id);
  const draft = await readJson<Snapshot>(file);
  if (draft && anotherInstance(draft.pid)) return;
  const thread = await target.thread(id);
  if (draft && thread && stillCurrent(thread, draft)) {
    if (!draft.format && draft.message) draft.message.parts = migrateDraft(draft.message.parts);
    applyReply(thread, draft);
    const asks: unknown[] = Array.isArray(draft.asks) ? draft.asks : [];
    const asking = asks.filter(isRequest);
    if (thread.archivedAt) delete thread.asking;
    else if (asking.length > 0) thread.asking = asking.map((request) => ({ request }));
    // One still asking what an earlier quit left it asking (answered, it was about to go on): asked again, never cut off.
    else if (!thread.asking?.length) thread.stopped = { at: Date.now(), by: "quit" };
    // The CLI may have persisted a different prefix of the turn. Rebuild from the recovered transcript.
    delete thread.agentSession;
    await target.saveThread(thread);
  }
  await rm(file, { force: true });
}

export async function recoverReplies(target: Store): Promise<void> {
  const files = await readdir(folder(target)).catch((error: unknown) => {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) report(error);
    return [];
  });
  for (const file of files) {
    const id = path.basename(file, ".json");
    if (file === id + ".json" && isThreadId(id)) await recover(target, id).catch(report);
  }
}
