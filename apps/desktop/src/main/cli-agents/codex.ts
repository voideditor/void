import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { z } from "zod";
import { SAID_NO } from "../../shared/saidNo";
import { exec } from "../children";
import { asText } from "../json";
import { isProgram, pathDirs } from "../which";
import { codexEnv, CodexHome, initialize } from "./codex-home";
import { CodexMessages } from "./codex-messages";
import { ARGS, developer, NOT_ASKED, threadConfig } from "./codex-tools";
import { notHandled, onServer, RpcProcess, within, type Json, type Said } from "./rpc";
import { Calls, messageOf, notHere, notSignedIn, promptParts, saidBy, signInAgain, standIns, stopped, type Agent, type AgentEvent, type AgentModel, type AgentTurn, type Found, type Placement, type SignIn } from "./types";

/**
 * Codex on the user's ChatGPT plan: OpenAI's own `codex app-server` (`codex app-server generate-ts` has its protocol), one
 * per turn, in the chat's worktree. Its base instructions are the app's system prompt and its own tools are turned off
 * (codex-tools.ts): it works with the app's tools, an MCP server of its thread's, offered to its model as its own would be.
 * Anything of its own left that would change the machine asks the user first.
 */

const FALLBACK: AgentModel[] = [{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol" }, { id: "gpt-6.2-astra", label: "GPT-6.2-Astra" }];
const ASK_MS = 20_000;
const INTERRUPT_MS = 1500;
const MARK_READ_MS = 500;
const MODELS_LISTED = 100;
const SIGNED_OUT = signInAgain("Codex");

const Started = z.object({ thread: z.object({ id: z.string() }) });
const Begun = z.object({ turn: z.object({ id: z.string() }) });
const Account = z.object({ account: z.unknown().optional(), requiresOpenaiAuth: z.boolean() });
const Listed = z.object({
  model: z.string(),
  displayName: z.string(),
  hidden: z.boolean(),
  isDefault: z.boolean(),
  defaultReasoningEffort: z.string().nullish(),
  supportedReasoningEfforts: z.array(z.object({ reasoningEffort: z.string() })).default([]),
  // Its speeds besides its usual one: a Codex older than these has neither (and one they're not read from, as none).
  serviceTiers: z.array(z.object({ id: z.string(), name: z.string().nullish() })).nullish().catch(null),
  additionalSpeedTiers: z.array(z.string()).nullish().catch(null),
});
const Models = z.object({ data: z.array(Listed) });
/** Its own sign-in with ChatGPT: the page to open, then its word that it's done. */
const LoginStarted = z.object({ loginId: z.string(), authUrl: z.string() });
const LoginCompleted = z.object({ loginId: z.string().nullish(), success: z.boolean(), error: z.string().nullish() });
/** An edit's file: its path, how (added, deleted, updated: `kind.type`), and its diff (an added or deleted file's text whole). */
const FileUpdate = z.object({ path: z.string(), kind: z.unknown().optional(), diff: z.string().optional().catch((): undefined => {}) });
type FileUpdate = z.infer<typeof FileUpdate>;
const TurnError = z.object({ message: z.string(), codexErrorInfo: z.unknown().optional() });
type TurnError = z.infer<typeof TurnError>;
const McpResult = z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })).default([]), structuredContent: z.unknown().optional(), isError: z.boolean().optional() });
/** What a turn does: its words, its commands, its edits, its MCP tool calls, and its other tool calls (a web search, a subagent, an image), shown by their type. */
const Item = z.union([
  z.discriminatedUnion("type", [
    z.object({ type: z.literal("userMessage"), id: z.string(), clientId: z.string().nullish() }),
    // `questions`: its own question's (request_user_input_async), said as its words.
    z.object({ type: z.literal("agentMessage"), id: z.string(), text: z.string(), questions: z.array(z.unknown()).nullish() }),
    z.object({ type: z.literal("contextCompaction"), id: z.string() }),
    z.object({ type: z.literal("commandExecution"), id: z.string(), command: z.string(), status: z.string(), aggregatedOutput: z.string().nullish(), exitCode: z.number().nullish() }),
    z.object({ type: z.literal("fileChange"), id: z.string(), status: z.string(), changes: z.array(FileUpdate).default([]) }),
    z.object({ type: z.literal("mcpToolCall"), id: z.string(), server: z.string(), tool: z.string(), status: z.string(), arguments: z.unknown().optional(), result: McpResult.nullish(), error: z.object({ message: z.string() }).nullish() }),
  ]),
  z
    .object({ type: z.enum(["dynamicToolCall", "webSearch", "collabAgentToolCall", "imageView", "imageGeneration"]), id: z.string(), status: z.string().optional() })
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

/** The thread it goes on with: the session's, or (none, or one Codex doesn't have) a new one. */
async function thread(codex: RpcProcess, turn: AgentTurn & { settings: Record<string, Json> }): Promise<string> {
  if (turn.session) {
    try {
      return (await codex.request({ method: "thread/resume", params: { threadId: turn.session, ...turn.settings }, schema: Started })).thread.id;
    } catch (error) {
      if (codex.failure || turn.signal.aborted || !/no rollout found|invalid session id|not found/i.test(messageOf(error))) throw error;
    }
  }
  return (await codex.request({ method: "thread/start", params: turn.settings, schema: Started })).thread.id;
}

function codexError(cause: unknown): Error {
  const message = messageOf(cause);
  if (/not (logged|signed) in|unauthorized/i.test(message) && !message.startsWith("Codex isn't")) return new Error(`${SIGNED_OUT} (${message})`);
  return new Error(saidBy("Codex", message));
}

function turnError(error: TurnError | null): Error {
  const message = error?.message.trim() ?? "Codex's turn failed.";
  const info = typeof error?.codexErrorInfo === "string" ? ERRORS.get(error.codexErrorInfo) : undefined;
  return new Error(info ? `${info} (${message})` : `Codex: ${message}`);
}

/** `ls` for Codex's `/bin/zsh -lc 'ls'`. */
const unwrapShell = (command: string) => /^(?:\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command.trim())?.[2] ?? command;
const shortPath = (cwd: string, file: string) => (path.relative(cwd, file).startsWith("..") ? file : path.relative(cwd, file));
const decision = (allowed: boolean) => ({ decision: allowed ? "accept" : "decline" });

function commandOutcome(item: Extract<Item, { type: "commandExecution" }>): { output: string; error: boolean } {
  if (item.status === "declined") return { output: SAID_NO.commandNotAllowed, error: true };
  return { output: item.aggregatedOutput ?? "", error: item.status !== "completed" || (item.exitCode ?? 0) !== 0 };
}

/** What an MCP tool call gave back: its error, its structured content, or its text. */
function mcpOutcome(item: Extract<Item, { type: "mcpToolCall" }>): { output: string; error: boolean } {
  if (item.error) return { output: item.error.message, error: true };
  const result = item.result;
  const structured = result?.structuredContent ?? null;
  const output = structured === null ? (result?.content ?? []).map((c) => c.text ?? "").join("\n") : asText(structured);
  return { output, error: item.status === "failed" || result?.isError === true };
}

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
    const config = threadConfig(codex.start.env, turn.mcp);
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
    const input = inputOf(turn.prompt);
    // Its service tier as the user has it here, fast or (null) its usual speed, whatever Codex's own config says.
    const params = { threadId: this.threadId, input, model: turn.model || null, effort: turn.effort, serviceTier: turn.fast, summary: "detailed" };
    const begun = await codex.request({ method: "turn/start", params, schema: Begun });
    this.turnId = begun.turn.id;
    turn.steerable?.((prompt, placement) => this.steer(prompt, placement), "immediate");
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
    // Stopped, only how what was under way ended.
    if (this.turn.signal.aborted && event.type !== "tool-end") return;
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
      case "userMessage":
        return;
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

/** The service tier that makes a model fast: the one Codex names Fast ("priority"); or, an older Codex's, its "fast" speed tier. */
function fastTier(m: z.infer<typeof Listed>): string | undefined {
  const tiers = m.serviceTiers ?? [];
  const named = tiers.find((t) => t.name?.toLowerCase() === "fast") ?? tiers.find((t) => t.id === "priority" || t.id === "fast");
  if (named) return named.id;
  return tiers.length === 0 && m.additionalSpeedTiers?.includes("fast") ? "fast" : undefined;
}

/**
 * Its own sign-in with ChatGPT, as its app's is: asked of its app-server, which gives the page to open in the browser and
 * says once that's done (its login server, on this computer, waiting for the page meanwhile). Stopped, it's ended.
 */
async function signIn({ env, signal, going, open }: SignIn): Promise<void> {
  const file = codexAt(env);
  if (!file) throw notHere("Codex");
  signal.throwIfAborted();
  const codex = new RpcProcess({ name: "Codex", file, args: ARGS, cwd: os.homedir(), env: codexEnv(env) });
  const stop = () => void codex.stop();
  signal.addEventListener("abort", stop, { once: true });
  try {
    await within(initialize(codex), ASK_MS);
    let loginId: string | null = null;
    const completed = new Promise<z.infer<typeof LoginCompleted>>((resolve) => {
      codex.onNotification = (said) => {
        const done = said.method === "account/login/completed" ? LoginCompleted.safeParse(said.params) : null;
        if (done?.success && (!done.data.loginId || done.data.loginId === loginId)) resolve(done.data);
      };
    });
    const started = await within(codex.request({ method: "account/login/start", params: { type: "chatgpt" }, schema: LoginStarted }), ASK_MS);
    loginId = started.loginId;
    going("browser");
    await open(started.authUrl);
    const done = await Promise.race([completed, codex.exited.then(() => Promise.reject(codex.failure ?? new Error("Codex stopped.")))]);
    if (!done.success) throw notSignedIn("Codex", done.error ?? "");
  } catch (error) {
    throw signal.aborted ? stopped() : error;
  } finally {
    signal.removeEventListener("abort", stop);
    await codex.stop();
  }
}

async function listModels(found: Found, env: Record<string, string>): Promise<AgentModel[]> {
  const codex = new RpcProcess({ name: "Codex", file: found.path, args: ARGS, cwd: os.homedir(), env: codexEnv(env) });
  try {
    const listed = await within(initialize(codex).then(() => codex.request({ method: "model/list", params: { limit: MODELS_LISTED }, schema: Models })), ASK_MS);
    const models = listed.data.filter((m) => !m.hidden).sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    const unique = new Map<string, AgentModel>();
    for (const m of models) {
      const efforts = m.supportedReasoningEfforts.map((e) => e.reasoningEffort);
      const fast = fastTier(m);
      unique.set(m.model, { id: m.model, label: m.displayName || m.model, ...(efforts.length > 0 && { efforts, defaultEffort: m.defaultReasoningEffort ?? efforts[0] }), ...(fast && { fast }) });
    }
    return unique.size ? [...unique.values()] : FALLBACK;
  } catch {
    return FALLBACK;
  } finally {
    await codex.stop();
  }
}

/**
 * The Codex CLI the app comes with (docs/design.md, Providers), as it does Claude Code (claude-code.ts's bundledClaude).
 * Packaged, the app's own chip's, in its resources (electron-builder.yml, scripts/codex.mjs); from source, npm's for this
 * machine (@openai/codex's, in vendor/<its target>/bin).
 */
export function bundledCodex(): string | null {
  const name = process.platform === "win32" ? "codex.exe" : "codex";
  if (app.isPackaged) return path.join(process.resourcesPath, "codex", name);
  try {
    const vendor = path.join(path.dirname(createRequire(require.resolve("@openai/codex/package.json")).resolve(`@openai/codex-${process.platform}-${process.arch}/package.json`)), "vendor");
    return fs.readdirSync(vendor).map((target) => path.join(vendor, target, "bin", name)).find((file) => fs.existsSync(file)) ?? null;
  } catch {
    return null;
  }
}

/** Where `codex` might be, as claude-code.ts's candidates are: the one the app comes with first (bundledCodex), then on PATH and where installers put it. */
function candidates(env: Record<string, string>): (string | null)[] {
  const checks = standIns(["codex"]);
  if (checks) return checks;
  const home = os.homedir();
  return [bundledCodex(), ...pathDirs(env.PATH).map((dir) => path.join(dir, "codex")), path.join(home, ".local/bin/codex"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex"];
}

/** The codex to run (docs/design.md, Providers): the app's own, as Claude Code's is; the first of the others only in a build without it. */
export const codexAt = (env: Record<string, string>): string | null => candidates(env).find(isProgram) ?? null;

export const codex: Agent = {
  id: "codex",
  name: "Codex",
  recommended: true,
  signIn,
  async find(env) {
    const file = codexAt(env);
    if (!file) return null;
    // "Logged in using ChatGPT", or "... using an API key"; signed out, it fails.
    const status = await exec(file, ["login", "status"], { env: codexEnv(env), timeout: ASK_MS }).then((done) => `${done.stdout}\n${done.stderr}`, () => null);
    if (status === null || /not logged in/i.test(status)) return null;
    return { path: file, how: /api key/i.test(status) ? "Codex with an OpenAI API key" : "ChatGPT plan" };
  },
  models: listModels,
  async run(found, turn) {
    turn.signal.throwIfAborted();
    await new CodexTurn(found, turn).run();
  },
};
