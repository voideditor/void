import path from "node:path";
import { z } from "zod";
import { SAID_NO } from "../../shared/saidNo";
import { FALLBACK, look, readUsage, signIn } from "./codex-account";
import { Command, commandOutcome, McpCall, mcpOutcome, webCall, webOutcome, WebSearch } from "./codex-calls";
import { CodexHome } from "./codex-home";
import { CodexMessages } from "./codex-messages";
import { developer, NOT_ASKED, threadConfig } from "./codex-tools";
import { notHandled, onServer, within, type Json, type RpcProcess, type Said } from "./rpc";
import { Calls, CUT_HEARD_MS, CUT_MS, messageOf, promptParts, saidBy, signInAgain, StuckConversation, type Agent, type AgentEvent, type AgentTurn, type CutIn, type Found, type Placement } from "./types";

export { bundledCodex, codexAt } from "./codex-account";

/**
 * Codex on the user's ChatGPT plan: OpenAI's own `codex app-server` (`codex app-server generate-ts` has its protocol), one
 * per turn, in the chat's worktree. Its base instructions are the app's system prompt and its own tools are turned off, but its
 * web search (codex-tools.ts): it works with the app's tools, an MCP server of its thread's, offered to its model as its own would be.
 * Anything of its own left that would change the machine asks the user first.
 */

const ASK_MS = 20_000;
const INTERRUPT_MS = 1500;
const MARK_READ_MS = 500;
const SIGNED_OUT = signInAgain("Codex");

const Started = z.object({ thread: z.object({ id: z.string() }) });
const Begun = z.object({ turn: z.object({ id: z.string() }) });
const Account = z.object({ account: z.unknown().optional(), requiresOpenaiAuth: z.boolean() });
/** An edit's file: its path, how (added, deleted, updated: `kind.type`), and its diff (an added or deleted file's text whole). */
const FileUpdate = z.object({ path: z.string(), kind: z.unknown().optional(), diff: z.string().optional().catch((): undefined => {}) });
type FileUpdate = z.infer<typeof FileUpdate>;
const TurnError = z.object({ message: z.string(), codexErrorInfo: z.unknown().optional() });
type TurnError = z.infer<typeof TurnError>;
/** What a turn does: its words, its commands, its edits, its MCP tool calls, its web searches, and its other tool calls (a subagent, an image), shown by their type. */
const Item = z.union([
  z.discriminatedUnion("type", [
    z.object({ type: z.literal("userMessage"), id: z.string(), clientId: z.string().nullish() }),
    // `questions`: its own question's (request_user_input_async), said as its words.
    z.object({ type: z.literal("agentMessage"), id: z.string(), text: z.string(), questions: z.array(z.unknown()).nullish() }),
    z.object({ type: z.literal("contextCompaction"), id: z.string() }),
    Command,
    z.object({ type: z.literal("fileChange"), id: z.string(), status: z.string(), changes: z.array(FileUpdate).default([]) }),
    McpCall,
    WebSearch,
  ]),
  z
    .object({ type: z.enum(["dynamicToolCall", "collabAgentToolCall", "imageView", "imageGeneration"]), id: z.string(), status: z.string().optional() })
    .transform(({ type, ...item }) => ({ ...item, type: "other" as const, tool: type })),
]);
type Item = z.infer<typeof Item>;
/** An item, if it's one of those. */
const SomeItem = Item.optional().catch((): undefined => {});
const Thread = { threadId: z.string().optional() };
const Completed = z.object({ id: z.string(), status: z.string(), error: TurnError.nullish() });
const ReadState = z.object({ revision: z.string(), firstUnread: z.object({ type: z.literal("turn"), turnId: z.string() }).nullable().catch(null) });
const Notification = z.discriminatedUnion("method", [
  z.object({ method: z.literal("thread/readState/changed"), params: z.object({ threadId: z.string(), readState: ReadState }) }),
  z.object({ method: z.literal("item/agentMessage/delta"), params: z.object({ ...Thread, itemId: z.string(), delta: z.string() }) }),
  z.object({ method: z.literal("item/fileChange/patchUpdated"), params: z.object({ ...Thread, itemId: z.string(), changes: z.array(FileUpdate) }) }),
  z.object({ method: z.literal("item/started"), params: z.object({ ...Thread, item: SomeItem }) }),
  z.object({ method: z.literal("item/completed"), params: z.object({ ...Thread, item: SomeItem }) }),
  z.object({ method: z.literal("error"), params: z.object({ ...Thread, error: TurnError, willRetry: z.boolean().default(false) }) }),
  z.object({ method: z.literal("turn/completed"), params: z.object({ ...Thread, turn: Completed }) }),
]);
type Notification = z.infer<typeof Notification>;
const Asked = z.discriminatedUnion("method", [
  z.object({ method: z.literal("item/commandExecution/requestApproval"), params: z.object({ itemId: z.string(), command: z.string().nullish(), reason: z.string().nullish() }) }),
  z.object({ method: z.literal("item/fileChange/requestApproval"), params: z.object({ itemId: z.string(), reason: z.string().nullish() }) }),
  z.object({ method: z.literal("item/permissions/requestApproval"), params: z.object({ reason: z.string().nullish(), permissions: z.record(z.string(), z.json()).default({}) }) }),
  z.object({ method: z.literal("mcpServer/elicitation/request"), params: z.object({ serverName: z.string(), message: z.string().nullish(), _meta: z.object({ codex_approval_kind: z.unknown().optional(), tool_name: z.string().nullish() }).partial().nullish() }) }),
  z.object({ method: z.literal("item/tool/requestUserInput"), params: z.object({ questions: z.array(z.object({ id: z.string() })) }).catch({ questions: [] }) }),
]);
type Asked = z.infer<typeof Asked>;
type Params<M extends Asked["method"]> = Extract<Asked, { method: M }>["params"];
const ERRORS = new Map([["unauthorized", SIGNED_OUT], ["modelNotFound", "Codex can't use this model."], ["usageLimitExceeded", "You've hit your ChatGPT plan's Codex limit."]]);
/**
 * OpenAI refusing Codex's web search offered directly, as 0.2.76 to 0.2.78 did (codex-tools.ts's appServer). A conversation it was
 * refused in keeps that offer in its history, so it's refused from then on.
 */
const STUCK = /Function 'web\.run' is reserved/;

/** The thread it goes on with: the session's, or (none) a new one. One Codex doesn't have, the chat starts anew, told what's been said (reply.ts). */
async function thread(codex: RpcProcess, turn: AgentTurn & { settings: Record<string, Json> }): Promise<string> {
  if (turn.session) {
    try {
      return (await codex.request({ method: "thread/resume", params: { threadId: turn.session, ...turn.settings }, schema: Started })).thread.id;
    } catch (error) {
      if (codex.failure || turn.signal.aborted || !/no rollout found|invalid session id|not found/i.test(messageOf(error))) throw error;
      throw new StuckConversation(messageOf(error));
    }
  }
  return (await codex.request({ method: "thread/start", params: turn.settings, schema: Started })).thread.id;
}

function codexError(cause: unknown): Error {
  if (cause instanceof StuckConversation) return cause;
  const message = messageOf(cause);
  if (/not (logged|signed) in|unauthorized/i.test(message) && !message.startsWith("Codex isn't")) return new Error(`${SIGNED_OUT} (${message})`);
  return new Error(saidBy("Codex", message));
}

function turnError(error: TurnError | null): Error {
  const message = error?.message.trim() ?? "Codex's turn failed.";
  if (STUCK.test(message)) return new StuckConversation(`Codex: ${message}`);
  const info = typeof error?.codexErrorInfo === "string" ? ERRORS.get(error.codexErrorInfo) : undefined;
  return new Error(info ? `${info} (${message})` : `Codex: ${message}`);
}

/** `ls` for Codex's `/bin/zsh -lc 'ls'`. */
const unwrapShell = (command: string) => /^(?:\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim())?.[2] ?? command;
const shortPath = (cwd: string, file: string) => (path.relative(cwd, file).startsWith("..") ? file : path.relative(cwd, file));
const decision = (allowed: boolean) => ({ decision: allowed ? "accept" : "decline" });

/** Initial and mid-turn input have the same text and inline image format. */
const inputOf = (prompt: AgentTurn["prompt"]) => promptParts(prompt).map((part) => part.type === "text"
  ? { ...part, text_elements: [] }
  : { type: "image", url: `data:${part.mimeType};base64,${part.data}` });

/** One turn on its own app-server: its notifications into events, its asks to the user. */
class CodexTurn {
  private threadId: string | null = null;
  private turnId: string | null = null;
  private readState: z.infer<typeof ReadState> | null = null;
  private readonly calls = new Calls((event) => this.emit(event));
  private readonly messages = new CodexMessages((event) => this.emit(event));
  private readonly files = new Map<string, string[]>();
  private readonly changes = new Map<string, FileUpdate[]>();
  /** Its compactions said to start. */
  private readonly compactions = new Set<string>();
  private lastError: TurnError | null = null;
  private finish: () => void = () => {};
  private fail: (error: Error) => void = () => {};
  /** Settles as the turn ends. Failed before it's awaited, it isn't unhandled. */
  private readonly done = new Promise<void>((resolve, reject) => Object.assign(this, { finish: resolve, fail: reject }));
  private readonly home: CodexHome;
  private readonly codex: RpcProcess;
  /** Its turn's being cut for what the user sends now (`cutIn`): told as it ends, which isn't the run's end. */
  private cut: (() => void) | null = null;
  /** Its prompt's in its thread: the turn's, or what the user sent now since. */
  private had = () => this.emit({ type: "has" });

  constructor(
    found: Found,
    private readonly turn: AgentTurn,
  ) {
    this.done.catch(() => {});
    this.home = new CodexHome(found, turn);
    this.codex = this.home.codex;
    this.codex.onNotification = (said) => this.notified(said);
    this.codex.onRequest = (said) => this.requested(said);
    void this.codex.exited.then(() => this.fail(this.codex.failure ?? new Error("Codex stopped unexpectedly.")));
  }

  /** Only an acknowledgement for this turn counts. It can end between queuing and delivery. */
  private async steer(prompt: AgentTurn["prompt"], placement?: Placement): Promise<boolean | "queued"> {
    const { threadId, turnId } = this;
    if (!threadId || !turnId || this.turn.signal.aborted) return false;
    if (placement) this.messages.queue(placement);
    const params = { threadId, input: inputOf(prompt), expectedTurnId: turnId, ...(placement && { clientUserMessageId: placement.id }) };
    const sent = this.codex.request({ method: "turn/steer", params, schema: z.object({ turnId: z.string() }) });
    const ok = await within(sent, ASK_MS).then((ack) => ack.turnId === turnId, () => false);
    return placement ? this.messages.acknowledged(placement.id, ok) : ok;
  }

  /** What the user sends now: its turn's interrupted, and `prompt` is its thread's next, in this same run. */
  private readonly cutIn: CutIn = async (prompt, { cut, placed, had }) => {
    const { threadId, turnId, codex } = this;
    const stoppedByUser = () => this.turn.signal.aborted;
    if (!threadId || !turnId || stoppedByUser()) return false;
    const ended = new Promise<boolean>((resolve) => (this.cut = () => resolve(true)));
    codex.request({ method: "turn/interrupt", params: { threadId, turnId }, schema: z.unknown() }).catch(() => {});
    setTimeout(cut, CUT_HEARD_MS);
    // Its run ended first, or it won't: its end is the run's (again).
    const over = this.done.then(() => false, () => false);
    const stopped = await within(Promise.race([over, ended]), CUT_MS).catch(() => false);
    this.cut = null;
    if (!stopped) return false;
    this.calls.endAll(SAID_NO.stopped);
    // The next one's end can be read with the answer that says which it is.
    this.turnId = null;
    this.messages.cut();
    placed();
    this.had = had;
    // It's told nothing more, then.
    if (stoppedByUser()) {
      this.finish();
      return true;
    }
    try {
      await within(this.begin(prompt), ASK_MS);
      return true;
    } catch {
      this.finish();
      return false;
    }
  };

  /** A turn on its thread: its service tier as the user has it here, fast or (null) its usual speed, whatever Codex's own config says. */
  private async begin(prompt: AgentTurn["prompt"]): Promise<void> {
    const { codex, threadId, turn } = this;
    const params = { threadId, input: inputOf(prompt), model: turn.model || null, effort: turn.effort, serviceTier: turn.fast, summary: "detailed" };
    this.turnId = (await codex.request({ method: "turn/start", params, schema: Begun })).turn.id;
  }

  async run(): Promise<void> {
    const { codex, turn } = this;
    // Interrupted, Codex ends its turn; if it doesn't soon, or none's started, it's stopped.
    const cancel = () => {
      const { threadId, turnId } = this;
      if (!threadId || !turnId) return false;
      codex.request({ method: "turn/interrupt", params: { threadId, turnId }, schema: z.unknown() }).catch(() => {});
      return true;
    };
    await onServer(codex, turn.signal, { cancel, graceMs: INTERRUPT_MS }, () => this.converse()).catch((error: unknown) => {
      if (!turn.signal.aborted) throw codexError(error);
    });
  }

  /** Starts the turn on its thread, and waits for it to end. */
  private async converse(): Promise<void> {
    const { codex, turn } = this;
    const config = threadConfig(codex.start.env, turn.mcp, !turn.shut);
    const settings: Record<string, Json> = { cwd: turn.cwd, model: turn.model || null, approvalPolicy: "untrusted", sandbox: "workspace-write", config, baseInstructions: turn.system, developerInstructions: developer(turn.mcp), ephemeral: turn.ephemeral };
    await this.home.connect();
    // Private chats already checked the login in connect(). Detect sign-out early on older chats too.
    if (!this.home.separate) {
      codex.request({ method: "account/read", params: {}, schema: Account }).then((answer) => {
        if (!answer.account && answer.requiresOpenaiAuth) this.fail(new Error(SIGNED_OUT));
      }, () => {});
    }
    this.threadId = await thread(codex, { ...turn, session: this.home.session, settings });
    turn.emit({ type: "session", id: this.home.sessionId(this.threadId) });
    await this.begin(turn.prompt);
    turn.steerable?.((prompt, placement) => this.steer(prompt, placement), "immediate", this.cutIn);
    await this.done;
    // Codex publishes its local unread marker before turn/completed. Only acknowledge this reply, never
    // earlier unread turns or a newer manual mark. A revision conflict must leave the reply intact.
    const { readState } = this;
    if (!this.home.separate && !turn.ephemeral && !turn.signal.aborted && readState?.firstUnread?.turnId === this.turnId) {
      const mark = { threadId: this.threadId, operation: { type: "read" }, expectedRevision: readState.revision };
      await within(codex.request({ method: "thread/readState/update", params: mark, schema: z.unknown() }), MARK_READ_MS).catch(() => {});
    }
  }

  private emit(event: AgentEvent): void {
    // Stopped, only how what was under way ended, and what's in its thread.
    if (this.turn.signal.aborted && event.type !== "tool-end" && event.type !== "has") return;
    this.turn.emit(event);
  }

  /** An edit's call, once its files are known. */
  private startEdit(id: string, changes: FileUpdate[]): void {
    if (changes.length) this.files.set(id, changes.map((c) => shortPath(this.turn.cwd, c.path)));
    if (changes.length) this.changes.set(id, changes.map((c) => ({ ...c, path: shortPath(this.turn.cwd, c.path) })));
    const files = this.files.get(id);
    // Its diffs too, for its line counts beside its call (renderer/toolLines.ts).
    if (files) this.calls.start(id, { name: "apply_patch", server: null, input: { files: files.join(", "), changes: this.changes.get(id) ?? [] } });
  }

  private startItem(item: Item): void {
    const start = (name: string, input: unknown, server: string | null = null) => void this.calls.start(item.id, { name, server, input });
    switch (item.type) {
      case "userMessage":
        return this.messages.user(item);
      case "agentMessage":
        return;
      // Codex compacting its conversation (docs/design.md, Compacted): once, however often it's said to start.
      case "contextCompaction":
        if (!this.compactions.has(item.id)) this.emit({ type: "compaction", state: "started" });
        this.compactions.add(item.id);
        return;
      case "commandExecution":
        return start("shell", { command: unwrapShell(item.command) });
      case "fileChange":
        return this.startEdit(item.id, item.changes);
      case "mcpToolCall":
        return start(item.tool, item.arguments ?? {}, item.server);
      case "webSearch":
        return void this.calls.start(item.id, webCall(item));
      case "other":
        return start(item.tool, {});
    }
  }

  /** A message's end: what of it didn't come streamed. Its own question said as its words, it's told to ask with the app's. */
  private endMessage(item: Extract<Item, { type: "agentMessage" }>): void {
    this.messages.complete(item.id, item.text);
    // None's offered (codex-tools.ts), so this would be one a newer Codex had another way.
    if (item.questions?.length) void this.steer(NOT_ASKED);
  }

  private endItem(item: Item): void {
    this.startItem(item);
    switch (item.type) {
      // In its thread. Its prompt has no ID of ours (turn/start isn't given one), a steer its own.
      case "userMessage":
        return item.clientId ? this.emit({ type: "has", id: item.clientId }) : this.had();
      case "agentMessage":
        return this.endMessage(item);
      case "contextCompaction":
        return this.emit({ type: "compaction", state: "made" });
      case "commandExecution":
        return this.calls.end(item.id, commandOutcome(item));
      case "fileChange": {
        const done = item.status === "completed";
        if (item.status === "declined") return this.calls.end(item.id, { output: SAID_NO.changesNotAllowed, error: true });
        return this.calls.end(item.id, { output: done ? `Edited ${this.files.get(item.id)?.join(", ") ?? "files"}.` : `The edit was ${item.status}.`, error: !done });
      }
      case "mcpToolCall":
        return this.calls.end(item.id, mcpOutcome(item));
      case "webSearch":
        this.calls.known(item.id, webCall(item));
        return this.calls.end(item.id, webOutcome(item));
      case "other":
        return this.calls.end(item.id, { output: item.status === "failed" ? "Failed." : "Done.", error: item.status === "failed" });
    }
  }

  private notified(said: Said): void {
    const parsed = Notification.safeParse(said);
    // Its subagents' threads run in this process too: only this thread's are shown.
    if (parsed.success && (parsed.data.params.threadId ?? this.threadId) === this.threadId) this.handle(parsed.data);
  }

  private handle(note: Notification): void {
    switch (note.method) {
      case "thread/readState/changed":
        this.readState = note.params.readState;
        return;
      case "item/agentMessage/delta":
        return this.messages.delta(note.params.itemId, note.params.delta);
      case "item/fileChange/patchUpdated":
        return this.startEdit(note.params.itemId, note.params.changes);
      case "item/started":
        if (note.params.item) this.startItem(note.params.item);
        return;
      case "item/completed":
        if (note.params.item) this.endItem(note.params.item);
        return;
      case "error":
        if (!note.params.willRetry) this.lastError = note.params.error;
        return;
      case "turn/completed":
        return this.endTurn(note.params.turn);
    }
  }

  private endTurn(turn: z.infer<typeof Completed>): void {
    if (this.turnId !== null && turn.id !== this.turnId) return;
    if (this.cut) return this.cut();
    if (turn.status === "failed") this.fail(turnError(turn.error ?? this.lastError));
    else this.finish();
  }

  private async requested(said: Said): Promise<Json> {
    if (said.method === "account/chatgptAuthTokens/refresh") return this.home.refresh(said.params);
    const parsed = Asked.safeParse(said);
    if (!parsed.success) throw notHandled(said.method);
    const asked = parsed.data;
    switch (asked.method) {
      case "item/commandExecution/requestApproval":
        return this.approveCommand(asked.params);
      case "item/fileChange/requestApproval":
        this.startEdit(asked.params.itemId, []);
        return decision(await this.turn.approve({ id: asked.params.itemId, tool: "Edit files", summary: this.files.get(asked.params.itemId)?.join(", ") ?? asked.params.reason ?? "Files" }));
      case "item/permissions/requestApproval": {
        const allowed = await this.turn.approve({ id: null, tool: "Grant access", summary: asked.params.reason ?? "More access" });
        return { permissions: allowed ? asked.params.permissions : {}, scope: "turn" };
      }
      case "mcpServer/elicitation/request":
        return this.approveMcp(asked.params);
      case "item/tool/requestUserInput":
        // Its own question (none's offered: codex-tools.ts), each answered by telling it to ask with the app's.
        return { answers: Object.fromEntries(asked.params.questions.map((q) => [q.id, { answers: [NOT_ASKED] }])) };
    }
  }

  private async approveCommand(asked: Params<"item/commandExecution/requestApproval">): Promise<Json> {
    const command = unwrapShell(asked.command ?? "");
    this.calls.start(asked.itemId, { name: "shell", server: null, input: { command } });
    return decision(await this.turn.approve({ id: asked.itemId, tool: "Run command", summary: command || (asked.reason ?? "A command") }));
  }

  /** Codex's own ask before an MCP tool call (Void's are allowed); a server's own form, the app can't show. */
  private async approveMcp(asked: Params<"mcpServer/elicitation/request">): Promise<Json> {
    const codexAsks = asked._meta?.codex_approval_kind !== undefined;
    const allowed =
      codexAsks && (asked.serverName === this.turn.mcp?.name || (await this.turn.approve({ id: null, tool: "Use tool", summary: `${asked.serverName}: ${asked._meta?.tool_name ?? asked.message ?? ""}` })));
    return { action: allowed ? "accept" : "decline", content: null, _meta: null };
  }
}

export const codex: Agent = {
  id: "codex",
  name: "Codex",
  recommended: true,
  accounts: true,
  signIn,
  look,
  fallback: FALLBACK,
  usage: readUsage,
  async run(found, turn) {
    turn.signal.throwIfAborted();
    await new CodexTurn(found, turn).run();
  },
};
