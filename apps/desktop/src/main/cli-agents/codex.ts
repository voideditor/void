import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { z } from "zod";
import { SAID_NO } from "../../shared/saidNo";
import { exec } from "../children";
import { asText } from "../json";
import { conductorCopies, isProgram, pathDirs } from "../which";
import { notHandled, onServer, RpcProcess, within, type Json, type Said } from "./rpc";
import { agentEnv, Calls, messageOf, notHere, notSignedIn, saidBy, signInAgain, standIns, stopped, type Agent, type AgentEvent, type AgentModel, type AgentTurn, type Found, type SignIn } from "./types";

/**
 * Codex on the user's ChatGPT plan: OpenAI's own `codex app-server` (`codex app-server generate-ts` has its protocol), one
 * per turn, in the chat's worktree. Its base instructions are the app's system prompt and its own tools (its shell, its
 * edits, its web search and images) are turned off: it works with the app's tools, an MCP server of its thread's. Anything
 * of its own left that would change the machine asks the user first.
 */

/** What would sign Codex in some other way than the user's login, and other agents' variables. */
const DROP = ["OPENAI_API_KEY", "OPENAI_BASE_URL", "CODEX_", "CLAUDE", "ANTHROPIC_"];
/** Where the app-server reads Void's MCP token from (in no config; Codex's commands don't inherit *TOKEN* variables). */
const TOKEN_VAR = "VOID_MCP_TOKEN";
const FALLBACK: AgentModel[] = [{ id: "gpt-6.2-sol", label: "GPT-6.2-Sol" }, { id: "gpt-6.2-astra", label: "GPT-6.2-Astra" }];
const ARGS = ["app-server"];
const ASK_MS = 20_000;
const INTERRUPT_MS = 1500;
const DAY_SECONDS = 86_400;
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
const FileUpdate = z.object({ path: z.string() });
const TurnError = z.object({ message: z.string(), codexErrorInfo: z.unknown().optional() });
type TurnError = z.infer<typeof TurnError>;
const McpResult = z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })).default([]), structuredContent: z.unknown().optional(), isError: z.boolean().optional() });
/** What a turn does: its words, its commands, its edits, its MCP tool calls, and its other tool calls (a web search, a subagent, an image), shown by their type. */
const Item = z.union([
  z.discriminatedUnion("type", [
    z.object({ type: z.literal("agentMessage"), id: z.string(), text: z.string() }),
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
const Notification = z.discriminatedUnion("method", [
  z.object({ method: z.literal("item/agentMessage/delta"), params: z.object({ ...Thread, itemId: z.string(), delta: z.string() }) }),
  z.object({ method: z.literal("item/fileChange/patchUpdated"), params: z.object({ ...Thread, itemId: z.string(), changes: z.array(FileUpdate) }) }),
  z.object({ method: z.literal("item/started"), params: z.object({ ...Thread, item: SomeItem }) }),
  z.object({ method: z.literal("item/completed"), params: z.object({ ...Thread, item: SomeItem }) }),
  z.object({ method: z.literal("error"), params: z.object({ ...Thread, error: TurnError, willRetry: z.boolean().default(false) }) }),
  z.object({ method: z.literal("turn/completed"), params: z.object({ ...Thread, turn: z.object({ id: z.string(), status: z.string(), error: TurnError.nullish() }) }) }),
]);
type Notification = z.infer<typeof Notification>;
const Asked = z.discriminatedUnion("method", [
  z.object({ method: z.literal("item/commandExecution/requestApproval"), params: z.object({ itemId: z.string(), command: z.string().nullish(), reason: z.string().nullish() }) }),
  z.object({ method: z.literal("item/fileChange/requestApproval"), params: z.object({ itemId: z.string(), reason: z.string().nullish() }) }),
  z.object({ method: z.literal("item/permissions/requestApproval"), params: z.object({ reason: z.string().nullish(), permissions: z.record(z.string(), z.json()).default({}) }) }),
  z.object({ method: z.literal("mcpServer/elicitation/request"), params: z.object({ serverName: z.string(), message: z.string().nullish(), _meta: z.object({ codex_approval_kind: z.unknown().optional(), tool_name: z.string().nullish() }).partial().nullish() }) }),
  z.object({ method: z.literal("item/tool/requestUserInput"), params: z.unknown().optional() }),
]);
type Asked = z.infer<typeof Asked>;
type Params<M extends Asked["method"]> = Extract<Asked, { method: M }>["params"];

/** Its own tools, off: what's left is the app's (its MCP server's). */
const OWN_TOOLS_OFF: Record<string, Json> = {
  ...Object.fromEntries(
    ["shell_tool", "unified_exec", "code_mode_host", "view_image", "image_generation", "computer_use", "browser_use", "browser_use_external", "in_app_browser", "apps", "plugins", "goals", "multi_agent", "sleep_tool", "tool_suggest", "hooks"].map(
      (feature): [string, Json] => [`features.${feature}`, false],
    ),
  ),
  include_apply_patch_tool: false,
  web_search: "disabled",
};
const ERRORS = new Map([["unauthorized", SIGNED_OUT], ["modelNotFound", "Codex can't use this model."], ["usageLimitExceeded", "You've hit your ChatGPT plan's Codex limit."]]);

function codexEnv(env: Record<string, string>, extra: Record<string, string> = {}): Record<string, string> {
  return { ...agentEnv(env, DROP), ...(env.CODEX_HOME ? { CODEX_HOME: env.CODEX_HOME } : {}), ...extra };
}

/** The MCP servers in the user's Codex config, each turned off (the app's own plugins come through its MCP server). */
function ownServersOff(env: Record<string, string>): Record<string, Json> {
  const home = env.CODEX_HOME || path.join(os.homedir(), ".codex");
  let config = "";
  try {
    config = fs.readFileSync(path.join(home, "config.toml"), "utf8");
  } catch {
    // none
  }
  const names = new Set([...config.matchAll(/^\[mcp_servers\.("[^"]+"|[^\].]+)\]/gm)].map((m) => m[1]));
  return Object.fromEntries([...names].map((name) => [`mcp_servers.${name}.enabled`, false]));
}

async function initialize(codex: RpcProcess): Promise<void> {
  // Experimental: for its base instructions (the app's system prompt in place of its own).
  await codex.request({ method: "initialize", params: { clientInfo: { name: "void", title: "Void", version: "1.0.0" }, capabilities: { experimentalApi: true, requestAttestation: false } }, schema: z.unknown() });
  codex.notify({ method: "initialized", params: {} });
}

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

/** One turn on its own app-server: its notifications into events, its asks to the user. */
class CodexTurn {
  private threadId: string | null = null;
  private turnId: string | null = null;
  private readonly calls = new Calls((event) => this.emit(event));
  /** Each message's words as they've streamed, and each edit's files. */
  private readonly said = new Map<string, string>();
  private readonly files = new Map<string, string[]>();
  /** Its compactions said to start. */
  private readonly compactions = new Set<string>();
  private lastError: TurnError | null = null;
  private finish: () => void = () => {};
  private fail: (error: Error) => void = () => {};
  /** Settles as the turn ends. Failed before it's awaited, it isn't unhandled. */
  private readonly done = new Promise<void>((resolve, reject) => Object.assign(this, { finish: resolve, fail: reject }));
  private readonly codex: RpcProcess;

  constructor(
    found: Found,
    private readonly turn: AgentTurn,
  ) {
    this.done.catch(() => {});
    this.codex = new RpcProcess({ name: "Codex", file: found.path, args: ARGS, cwd: turn.cwd, env: codexEnv(turn.env, turn.mcp ? { [TOKEN_VAR]: turn.mcp.token } : {}) });
    this.codex.onNotification = (said) => this.notified(said);
    this.codex.onRequest = (said) => this.requested(said);
    void this.codex.exited.then(() => this.fail(this.codex.failure ?? new Error("Codex stopped unexpectedly.")));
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
    // Void's MCP server, its token in TOKEN_VAR; its tools allowed without asking.
    const ours = turn.mcp ? { [`mcp_servers.${turn.mcp.name}`]: { url: turn.mcp.url, default_tools_approval_mode: "approve", tool_timeout_sec: DAY_SECONDS, bearer_token_env_var: TOKEN_VAR } } : {};
    const config = { ...OWN_TOOLS_OFF, ...ownServersOff(turn.env), ...ours };
    const settings: Record<string, Json> = { cwd: turn.cwd, model: turn.model || null, approvalPolicy: "untrusted", sandbox: "workspace-write", config, baseInstructions: turn.system, developerInstructions: null, ephemeral: turn.ephemeral };
    await initialize(codex);
    // Signed out, Codex would retry for a while before failing: it's told at once.
    codex.request({ method: "account/read", params: {}, schema: Account }).then((answer) => {
      if (!answer.account && answer.requiresOpenaiAuth) this.fail(new Error(SIGNED_OUT));
    }, () => {});
    this.threadId = await thread(codex, { ...turn, settings });
    turn.emit({ type: "session", id: this.threadId });
    const input = [{ type: "text", text: turn.prompt, text_elements: [] }];
    // Its service tier as the user has it here, fast or (null) its usual speed, whatever Codex's own config says.
    const params = { threadId: this.threadId, input, model: turn.model || null, effort: turn.effort, serviceTier: turn.fast, summary: "detailed" };
    const begun = await codex.request({ method: "turn/start", params, schema: Begun });
    this.turnId = begun.turn.id;
    await this.done;
  }

  private emit(event: AgentEvent): void {
    // Stopped, only how what was under way ended.
    if (this.turn.signal.aborted && event.type !== "tool-end") return;
    this.turn.emit(event);
  }

  /** An edit's call, once its files are known. */
  private startEdit(id: string, changes: { path: string }[]): void {
    if (changes.length) this.files.set(id, changes.map((c) => shortPath(this.turn.cwd, c.path)));
    const files = this.files.get(id);
    if (files) this.calls.start(id, { name: "apply_patch", server: null, input: { files: files.join(", ") } });
  }

  private startItem(item: Item): void {
    const start = (name: string, input: unknown, server: string | null = null) => void this.calls.start(item.id, { name, server, input });
    switch (item.type) {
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

  private endItem(item: Item): void {
    this.startItem(item);
    switch (item.type) {
      case "agentMessage": {
        // What of it didn't come streamed.
        const sent = this.said.get(item.id) ?? "";
        if (item.text !== sent) this.emit({ type: "text", delta: item.text.startsWith(sent) ? item.text.slice(sent.length) : item.text });
        return;
      }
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
      case "item/agentMessage/delta":
        this.said.set(note.params.itemId, (this.said.get(note.params.itemId) ?? "") + note.params.delta);
        return this.emit({ type: "text", delta: note.params.delta });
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
      case "turn/completed": {
        const { turn } = note.params;
        if (this.turnId !== null && turn.id !== this.turnId) return;
        if (turn.status === "failed") this.fail(turnError(turn.error ?? this.lastError));
        else this.finish();
      }
    }
  }

  private async requested(said: Said): Promise<Json> {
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
        return { answers: {} };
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
  const file = await codexAt(env);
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

/** Where `codex` might be: the app's own, on PATH, in Codex's or ChatGPT's app, where installers put it, and Conductor's copies, newest first. */
function candidates(env: Record<string, string>): (string | null)[] {
  const home = os.homedir();
  const apps = ["Codex", "ChatGPT"].map((name) => `/Applications/${name}.app/Contents/Resources/codex-cli/bin/codex`);
  return [bundledCodex(), ...pathDirs(env.PATH).map((dir) => path.join(dir, "codex")), ...apps, path.join(home, ".local/bin/codex"), "/opt/homebrew/bin/codex", "/usr/local/bin/codex", ...conductorCopies("codex", "codex")];
}

/** A `codex --version`'s, OpenAI's own Codex CLI's ("codex-cli 0.172.0"): its three numbers; anything else, none. */
const versionOf = (said: string): number[] | null => /codex-cli (\d+)\.(\d+)\.(\d+)/.exec(said)?.slice(1).map(Number) ?? null;
const newer = (a: number[], b: number[]): boolean => {
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && (a[at] ?? 0) > (b[at] ?? 0);
};

/**
 * The codex to run (docs/design.md, Providers): of those here (candidates), the newest of OpenAI's own Codex CLI, never
 * just the first. The app's own (bundledCodex) is first of them, so it's the one run unless the user's own is newer (the
 * ChatGPT app's, Homebrew's, one on PATH), and as new, it's still the app's. npm's first codex (0.1.x, which an old nvm Node
 * can still put first on PATH) knows API keys alone, so it can't sign in with ChatGPT ("Set the environment variable
 * OPENAI_API_KEY"); it, and a copy whose install is broken, say no codex-cli version, so they're passed over.
 */
export async function codexAt(env: Record<string, string>): Promise<string | null> {
  const checks = standIns(["codex"]);
  if (checks) return checks.find(isProgram) ?? null;
  const files = [...new Set(candidates(env).filter(isProgram))];
  const versions = await Promise.all(files.map((file) => exec(file, ["--version"], { env: codexEnv(env), timeout: ASK_MS }).then((done) => versionOf(done.stdout), () => null)));
  let best: { file: string; version: number[] } | null = null;
  for (const [i, file] of files.entries()) {
    const version = versions[i];
    if (version && (!best || newer(version, best.version))) best = { file, version };
  }
  return best?.file ?? null;
}

export const codex: Agent = {
  id: "codex",
  name: "Codex",
  recommended: true,
  signIn,
  async find(env) {
    const file = await codexAt(env);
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
