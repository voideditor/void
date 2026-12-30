import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { CanUseTool, HookCallback, Options, Query, SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { app } from "electron";
import { z } from "zod";
import { exec, ExecError } from "../children";
import { SAID_NO } from "../../shared/saidNo";
import { opt } from "../chats/shared";
import { agentIdentity } from "../identity";
import { asText, parseAs } from "../json";
import { isProgram, pathDirs } from "../which";
import { settingsSignIn, type SettingsSignIn } from "./claude-settings";
import { noFolder } from "./own-folders";
import { within } from "./rpc";
import { agentEnv, CUT_HEARD_MS, messageOf, notHere, runSignIn, signInAgain, standIns, StuckConversation, type Agent, type AgentModel, type AgentPrompt, type AgentTurn, type CutIn, type Found, type SearchLink, type SentNow, type Usage } from "./types";

/**
 * Claude Code on the user's Claude plan: their own login, run through Anthropic's Agent SDK. Its own tools are turned off, but
 * its web search, and its system prompt is the app's: it works with the app's tools, over MCP, as a reply from an API key's
 * model does.
 */

/** What keeps Claude Code from signing in as itself: API keys, and a host Claude Code session's variables. */
const DROP = ["ANTHROPIC_", "CLAUDE"];
const FALLBACK: AgentModel[] = [{ id: "default", label: "Default" }, { id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }, { id: "haiku", label: "Haiku" }];
const ASK_MS = 20_000;
const DAY_MS = 86_400_000;
const STDERR_KEPT = 50;
const STDERR_SHOWN = 3;
const Status = z.object({ loggedIn: z.boolean(), authMethod: opt(z.string()), subscriptionType: opt(z.string()), email: opt(z.string()), orgName: opt(z.string()) });
/** The plans whose accounts are an organization's, which it's said to be. */
const SHARED_PLANS = new Set(["team", "enterprise"]);
/** One of the plan's limits, as its /usage has them. */
const Limit = z.object({ utilization: opt(z.number()), utilization_precise: opt(z.number()), resets_at: opt(z.string()) });
const RateLimits = z.object({ five_hour: opt(Limit), seven_day: opt(Limit), model_scoped: opt(z.array(Limit.extend({ display_name: z.string() }))) });
const Listed = z.array(
  z.object({
    value: z.string(),
    displayName: z.string(),
    resolvedModel: z.string().optional(),
    supportsEffort: z.boolean().optional(),
    supportedEffortLevels: z.array(z.string()).optional(),
    supportsFastMode: opt(z.boolean()),
  }),
);
/** Its web search (the user's call, Dec 24), run on Anthropic's servers and on the user's plan: the one tool of its own it's offered. */
const SEARCH = "WebSearch";
/** What a search gives back, besides its words to the model: a list of links for each search it made, with its remarks between. */
const Searched = z.object({ results: z.array(z.union([z.string(), z.object({ content: z.array(z.object({ title: z.string(), url: z.string() })) })])) });
const Initialized = z.object({ fast_mode_disabled_reason: z.string().optional() });
/** Why fast mode can't be had on this sign-in at all (its plan, its provider, its organization), as Claude Code says it: then no model has it. */
const NO_FAST = new Set(["free", "preference", "extra_usage_disabled", "not_first_party", "disabled_by_env", "model_not_allowed"]);
/** A model's `fast`: Claude Code's fast mode, turned on with its `fastMode` setting. */
const FAST = "fast";
/** Its auto-compact window: 1M, which Claude Code caps at the model's own, so a chat compacts only near its model's whole window. */
const WHOLE_WINDOW = 1_000_000;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
type Effort = (typeof EFFORTS)[number];
const isEffort = (effort: string | null): effort is Effort => EFFORTS.some((e) => e === effort);

/** The user's environment for its own login, or (`home`) for another account's, which Claude Code keeps in a folder of its own. */
const loginEnv = (env: Record<string, string>, home: string | undefined): Record<string, string> => ({ ...agentEnv(env, DROP), ...(home && { CLAUDE_CONFIG_DIR: home }) });

/** The user's environment, with the sign-in from its settings (`by`), where that's what it's signed in by. */
function sdkEnv(env: Record<string, string>, { home }: Found, by: SettingsSignIn | null): Record<string, string> {
  const { name, version } = agentIdentity();
  return { ...loginEnv(env, home), ...by?.env, CLAUDE_AGENT_SDK_CLIENT_APP: `${name}/${version}` };
}

/** The sign-in its settings have now, where it's signed in by them: null, by its own login. */
const signInBy = async ({ bySettings, home }: Found): Promise<SettingsSignIn | null> => (bySettings ? settingsSignIn(home) : null);

/** Every model it offers, in its own picker's order, the default named for the model it is now: "Default (Opus 5.5)". */
function labels(listed: z.infer<typeof Listed>, fast: boolean): AgentModel[] {
  return listed.map((m) => {
    const efforts = m.supportsEffort ? (m.supportedEffortLevels ?? []).filter(isEffort) : [];
    const same = listed.find((o) => o.value !== m.value && o.resolvedModel === m.resolvedModel)?.displayName;
    return {
      id: m.value,
      label: m.value === "default" ? `Default (${same ?? "recommended"})` : m.displayName || m.value,
      ...(efforts.length > 0 && { efforts, defaultEffort: efforts.includes("high") ? "high" : efforts[0] }),
      ...(fast && m.supportsFastMode && { fast: FAST }),
    };
  });
}

/**
 * The Claude Code the Agent SDK comes with: new enough for it, and signed in as the user's is. Packaged, the app's own chip's, in
 * its resources (electron-builder.yml, scripts/claude-code.mjs); from source, the SDK's for this machine.
 */
function bundledClaude(): string | null {
  if (app.isPackaged) {
    const dir = path.join(process.resourcesPath, "claude-code");
    return (process.platform === "win32" ? ["claude.exe", "claude"] : ["claude"]).map((name) => path.join(dir, name)).find((file) => existsSync(file)) ?? null;
  }
  try {
    const pkg = createRequire(require.resolve("@anthropic-ai/claude-agent-sdk")).resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`);
    return path.join(path.dirname(pkg), "claude");
  } catch {
    return null;
  }
}

function candidates(env: Record<string, string>): (string | null)[] {
  const home = os.homedir();
  const checks = standIns(["claude"]);
  if (checks) return checks;
  const onPath = pathDirs(env.PATH).map((dir) => path.join(dir, "claude"));
  return [bundledClaude(), ...onPath, path.join(home, ".local/bin/claude"), path.join(home, ".claude/local/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];
}

/** mcp__server__tool → its server and tool. */
function splitName(name: string): { name: string; server: string | null } {
  const match = /^mcp__(.+?)__(.+)$/.exec(name);
  return { name: match?.[2] ?? name, server: match?.[1] ?? null };
}

function resultText(content: unknown): string {
  const blocks = z.array(z.object({ type: z.string(), text: z.string().optional() })).safeParse(content);
  return blocks.success ? blocks.data.map((b) => (b.type === "image" ? "[image]" : (b.text ?? ""))).join("\n") : asText(content);
}

/** A web search's links, each once; none, if it says them another way. */
function linksOf(result: unknown): SearchLink[] {
  const searched = Searched.safeParse(result);
  const all = searched.success ? searched.data.results.flatMap((found) => (typeof found === "string" ? [] : found.content)) : [];
  return [...new Map(all.map((link) => [link.url, link])).values()];
}

/** The app's tools ask the user themselves, as they do for any model, and a web search asks nothing, as an API key's model's doesn't; anything else of Claude Code's is refused (none should be there). */
function permissions(turn: AgentTurn): CanUseTool {
  return async (tool, input) =>
    turn.mcp !== null && (tool === SEARCH || splitName(tool).server === turn.mcp.name) ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: "Use this app's tools (the void MCP server's)." };
}

/**
 * As its web search ends, before its model has what it found: what the user sent meanwhile goes in with that, as it does at the end
 * of a call of the app's (reply.ts mcpTools).
 */
function searchEnding(turn: AgentTurn): Pick<Options, "hooks"> {
  const { ending } = turn;
  if (!ending || !turn.mcp) return {};
  const hook: HookCallback = async () => {
    await ending();
    return {};
  };
  const hooks = [{ matcher: SEARCH, hooks: [hook] }];
  return { hooks: { PostToolUse: hooks, PostToolUseFailure: hooks } };
}

/** What Claude Code's run with for a turn: e2e/claude-code-compaction.js runs the real one with these, against a stand-in API. */
export function options(found: Found, turn: AgentTurn & { stderr: string[]; abort: AbortController }, by: SettingsSignIn | null = null): Options {
  const { mcp } = turn;
  return {
    cwd: turn.cwd,
    pathToClaudeCodeExecutable: found.path,
    env: sdkEnv(turn.env, found, by),
    ...(turn.model === "default" || !turn.model ? {} : { model: turn.model }),
    ...(isEffort(turn.effort) && { effort: turn.effort }),
    // Its flag settings (none of the user's own are read, but how they sign in, `by`): fast mode, opted in to as the Agent SDK has it be; the whole window
    // before compacting, not the 400K Claude Code otherwise picks for a 1M model (compacting near 367K); and none of the notes it
    // keeps for itself about the project, which no other model has and nothing in the app shows (settingSources leaves those in).
    settings: { ...by?.settings, autoCompactWindow: WHOLE_WINDOW, autoMemoryEnabled: false, ...(turn.fast === FAST && { fastMode: true }) },
    ...(turn.session ? { resume: turn.session } : {}),
    // The app's system prompt and tools in place of Claude Code's, but its web search, in a chat (none for a quick answer); none of
    // the user's Claude Code settings (their hooks, permissions or CLAUDE.md: the app's prompt has the worktree's instructions already).
    systemPrompt: turn.system,
    tools: mcp && !turn.shut ? [SEARCH] : [],
    settingSources: [],
    ...(mcp ? { mcpServers: { [mcp.name]: { type: "http", url: mcp.url, headers: { Authorization: `Bearer ${mcp.token}` }, timeout: DAY_MS } }, strictMcpConfig: true } : {}),
    ...(turn.ephemeral ? { persistSession: false } : {}),
    // A Claude Code older than the SDK's own can't take MCP servers over its input.
    ...(mcp && found.path !== bundledClaude() ? { mcpServersDelivery: "argv" } : {}),
    permissionMode: "default",
    canUseTool: permissions(turn),
    ...searchEnding(turn),
    includePartialMessages: true,
    abortController: turn.abort,
    stderr: (data: string) => {
      turn.stderr.push(data);
      if (turn.stderr.length > STDERR_KEPT) turn.stderr.shift();
    },
  };
}

/**
 * A turn's messages, into events: its words as they stream, its tool calls (not its subagents'), its compactions, how it
 * ended. e2e/claude-code-compaction.js gives it a real Claude Code's messages.
 */
export class ClaudeTurn {
  private messageId = "";
  /**
   * Each message's text as it came streamed. Claude Code then sends the message again, whole, a block to a message (its
   * text's block 0 there, though it streamed as block 1 after its thinking): its text, said already, is said again only if
   * it never came streamed. Keyed by block number, a title came out twice ("Fix totalsFix totals").
   */
  private readonly streamed = new Map<string, string>();
  /** Tool calls of a subagent (Task), which show only as the Task call. */
  private readonly inner = new Set<string>();
  /** Its web searches' calls. */
  private readonly searches = new Set<string>();
  /** Its compaction: going (its status says so), ending (its status moved on, its boundary not come yet), made (its summary next). */
  private compacting: "no" | "going" | "ending" | "made" = "no";
  /** Whether it's begun on its prompt; null, once that's ended: begun and ended, stopped or not, it's in its conversation (e2e/sent-once.js, the real one). */
  private begun: boolean | null = false;
  /** What the user sent now (steerChannel's `cutIn`) that it hasn't answered yet, by the IDs it was written with: each told once it's on to it, and once it's in its conversation. */
  private readonly sentNow = new Map<string, SentNow>();
  /** What that cut has ended: the next result's its answer's. */
  private cutEnded = false;
  private unanswered: NodeJS.Timeout | undefined;
  failure: string | null = null;
  finish: () => void = () => {};
  readonly finished = new Promise<void>((resolve) => (this.finish = resolve));

  constructor(private readonly turn: AgentTurn) {}

  /** `id` is being written to it, to cut what it's doing: the result that comes of what's cut isn't the turn's end, but where `placed` is. */
  cutBy(id: string, say: SentNow): void {
    this.sentNow.set(id, say);
    this.cutEnded = false;
  }

  handle(message: SDKMessage): void {
    clearTimeout(this.unanswered);
    if (message.type === "system") this.turn.emit({ type: "session", id: message.session_id });
    if (message.type === "system" && message.subtype === "init" && this.begun === false) this.begun = true;
    this.compaction(message);
    if (message.type === "stream_event" && !message.parent_tool_use_id) this.streamEvent(message.event);
    if (message.type === "assistant") this.assistant(message);
    if (message.type === "user") this.results(message);
    if (message.type === "result") this.result(message);
  }

  /**
   * Claude Code's own compaction (docs/design.md, Compacted): started as its status says compacting; made at its boundary,
   * then with its summary, the synthetic message that follows; dropped if something else comes first once its status moves on.
   */
  private compaction(message: SDKMessage): void {
    if (message.type === "system") return this.compactionSaid(message);
    if (this.compacting === "made") this.summarized(message);
    else if (this.compacting === "ending") this.turn.emit({ type: "compaction", state: "dropped" });
    if (this.compacting === "made" || this.compacting === "ending") this.compacting = "no";
  }

  /** Its status and its boundary: started as its status says compacting, ending as it moves on, made at the boundary. */
  private compactionSaid(message: Extract<SDKMessage, { type: "system" }>): void {
    if (message.subtype === "compact_boundary") {
      this.compacting = "made";
      return this.turn.emit({ type: "compaction", state: "made" });
    }
    if (message.subtype !== "status") return;
    if (message.status === "compacting" && this.compacting !== "going") {
      this.compacting = "going";
      this.turn.emit({ type: "compaction", state: "started" });
    } else if (message.status !== "compacting" && this.compacting === "going") this.compacting = "ending";
  }

  /** Its summary: the synthetic message that follows its boundary. */
  private summarized(message: SDKMessage): void {
    if (message.type !== "user" || !message.isSynthetic) return;
    const { content } = message.message;
    const summary = typeof content === "string" ? content : content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n");
    if (summary.trim()) this.turn.emit({ type: "compaction", state: "made", summary: summary.trim() });
  }

  private result(message: Extract<SDKMessage, { type: "result" }>): void {
    this.turn.emit({ type: "session", id: message.session_id });
    if (this.begun) this.turn.emit({ type: "has" });
    this.begun = null;
    // What it was doing ended for what the user sent now, which it answers next: named by its answer's result, or, not named, the
    // one after, with nothing left waiting. If it never answers, that's the turn's end after all, and the chat's follow-up does.
    for (const { placed } of this.sentNow.values()) placed();
    for (const id of message.user_message_uuids ?? []) {
      this.sentNow.get(id)?.had();
      this.sentNow.delete(id);
    }
    if (this.cutEnded && !message.queued_turn_count) this.sentNow.clear();
    if (this.sentNow.size > 0) {
      this.cutEnded = true;
      this.unanswered = setTimeout(this.finish, UNANSWERED_MS).unref();
      return;
    }
    const said = message.subtype === "success" ? message.result : message.errors.join("\n");
    if (message.is_error) this.failure = said || "Claude Code stopped with an error.";
    this.finish();
  }

  private streamEvent(event: Extract<SDKMessage, { type: "stream_event" }>["event"]): void {
    if (event.type === "message_start") this.messageId = event.message.id;
    if (event.type !== "content_block_delta" || event.delta.type !== "text_delta") return;
    this.turn.emit({ type: "text", delta: event.delta.text });
    this.streamed.set(this.messageId, (this.streamed.get(this.messageId) ?? "") + event.delta.text);
  }

  private assistant(message: Extract<SDKMessage, { type: "assistant" }>): void {
    // Why it failed, which Claude Code gives as if the model had said it: the reply's failure, never its words.
    if (message.error) {
      this.failure ??= message.message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n") || message.error;
      return;
    }
    message.message.content.forEach((block) => {
      if (block.type === "tool_use" && block.name === SEARCH) this.searches.add(block.id);
      if (block.type === "tool_use" && message.parent_tool_use_id) this.inner.add(block.id);
      else if (block.type === "tool_use") this.turn.emit({ type: "tool-start", id: block.id, ...splitName(block.name), input: block.input });
      // Text that didn't come streamed.
      else if (block.type === "text" && !message.parent_tool_use_id && !(this.streamed.get(message.message.id) ?? "").includes(block.text)) this.turn.emit({ type: "text", delta: block.text });
    });
  }

  private results(message: SDKUserMessage): void {
    const content = message.message.content;
    if (message.parent_tool_use_id || typeof content === "string") return;
    for (const block of content) {
      if (block.type !== "tool_result" || this.inner.has(block.tool_use_id)) continue;
      const links = this.searches.has(block.tool_use_id) ? linksOf(message.tool_use_result) : [];
      const found = links.length ? links : resultText(block.content);
      const error = block.is_error === true;
      // Its web search, cut for what the user sent now.
      const cut = error && this.sentNow.size > 0;
      this.turn.emit({ type: "tool-end", id: block.tool_use_id, output: cut ? SAID_NO.stopped : found, error });
    }
  }
}

/** After a steer's written: Claude Code's to read before the tool's result it's given with comes (over its MCP server, not its input). */
const STEER_READ_MS = 50;
/** How long it has to begin answering what the user sent now, once what that cut has ended. */
const UNANSWERED_MS = 20_000;

function userContent(prompt: AgentPrompt): SDKUserMessage["message"]["content"] {
  if (typeof prompt === "string") return prompt;
  return prompt.map((part) => part.type === "text" ? part : { type: "image", source: { type: "base64", media_type: part.mimeType, data: part.data } });
}

/** How Claude Code takes a message mid-turn (`priority`), and the ID its answer names it by. */
type Sent = Pick<SDKUserMessage, "uuid" | "priority">;

/**
 * A turn's input: its prompt, then the user's steers as they come (`take`), each written as Claude Code takes one mid-turn,
 * into its next model call (`priority: "next"`), with the tool results it's about to send; and what the user sends now (`cutIn`),
 * for which it cuts what it's doing and answers that next, in the same process (`priority: "now"`). So its record says a message
 * came: stopped and gone on from in a new process instead, it adds a reply of its own that it never wrote ("No response
 * requested."). It stays open until the turn's result (`finished`): Claude Code asks for permissions over it too.
 */
export function steerChannel(finished: Promise<void>, cutBy: (id: string, say: SentNow) => void = () => {}) {
  const waiting: { prompt: AgentPrompt; sent: Sent; written: (sent: boolean) => void }[] = [];
  let wake = () => {};
  let over = false;
  void finished.then(() => {
    over = true;
    wake();
  });
  async function* input(prompt: AgentPrompt): AsyncGenerator<SDKUserMessage> {
    yield { type: "user", message: { role: "user", content: userContent(prompt) }, parent_tool_use_id: null };
    while (!over) {
      const steer = waiting.shift();
      if (!steer) {
        await new Promise<void>((resolve) => (wake = resolve));
        continue;
      }
      yield { type: "user", message: { role: "user", content: userContent(steer.prompt) }, parent_tool_use_id: null, ...steer.sent };
      steer.written(true);
    }
    for (const steer of waiting.splice(0)) steer.written(false);
  }
  /** Whether it's written: not once the turn's over (nor if it ends before it's taken from its input). */
  const write = async (prompt: AgentPrompt, how: Sent): Promise<boolean> => {
    if (over) return false;
    const writing = new Promise<boolean>((written) => {
      waiting.push({ prompt, sent: how, written });
      wake();
    });
    return Promise.race([writing, finished.then(() => false)]);
  };
  const take = async (prompt: AgentPrompt): Promise<boolean> => {
    const sent = await write(prompt, { priority: "next" });
    if (sent) await new Promise((resolve) => setTimeout(resolve, STEER_READ_MS));
    return sent;
  };
  const cutIn: CutIn = async (prompt, { cut, placed, had }) => {
    const uuid = randomUUID();
    cutBy(uuid, { placed, had });
    const sent = await write(prompt, { priority: "now", uuid });
    if (sent) setTimeout(cut, CUT_HEARD_MS);
    return sent;
  };
  return { input, take, cutIn };
}

/** How long a stopped turn's agent has to end it as asked, before it's ended outright. */
const INTERRUPT_MS = 5000;

async function runTurn(found: Found, turn: AgentTurn): Promise<void> {
  turn.signal.throwIfAborted();
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  const abort = new AbortController();
  const claude = new ClaudeTurn(turn);
  const stderr: string[] = [];
  const steers = steerChannel(claude.finished, (id, say) => claude.cutBy(id, say));
  turn.steerable?.(steers.take, "tool", steers.cutIn);
  const by = await signInBy(found);
  const q = query({ prompt: steers.input(turn.prompt), options: options(found, { ...turn, stderr, abort }, by) });
  // Stopped, it's asked to end its turn, as a person's Esc in a terminal does, so its own record keeps what it had written. Its
  // process ended outright, it loses that, and its next turn finds "No response requested." in its place, as if it had said
  // that (the user's call, Dec 23: "why is it telling user ... some random error they don't even know about"). Ended outright
  // only if it won't end.
  let outright: ReturnType<typeof setTimeout> | undefined;
  const onAbort = () => {
    void q.interrupt().catch(() => abort.abort());
    outright = setTimeout(() => abort.abort(), INTERRUPT_MS);
  };
  turn.signal.addEventListener("abort", onAbort, { once: true });
  // Stopped as it started.
  if (turn.signal.aborted) onAbort();
  try {
    for await (const message of q) claude.handle(message);
  } catch (error) {
    if (!turn.signal.aborted) claude.failure ??= messageOf(error);
  } finally {
    clearTimeout(outright);
    claude.finish();
    turn.signal.removeEventListener("abort", onAbort);
    q.close();
  }
  if (!turn.signal.aborted && claude.failure) throw failure(claude.failure, stderr);
}

function failure(said: string, stderr: string[]): Error {
  if (/authenticat|log ?in|OAuth|expired/i.test(said)) return new Error(`${signInAgain("Claude Code")} (${said})`);
  const tail = stderr.join("").trim().split("\n").slice(-STDERR_SHOWN).join("\n");
  return new Error(tail && !said.includes(tail) ? `${said}\n${tail}` : said);
}

/** Asks a session of its that's never sent anything (what it offers, how much of its plan is used), closed once it's answered. */
async function asked<T>(found: Found, env: Record<string, string>, ask: (session: Query) => Promise<T>): Promise<T> {
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  const stop = new AbortController();
  async function* idle(): AsyncGenerator<SDKUserMessage> {
    await new Promise((resolve) => stop.signal.addEventListener("abort", resolve));
    yield* [];
  }
  const by = await signInBy(found);
  // Opted in to fast mode, it says whether this sign-in can have it.
  const options: Options = { pathToClaudeCodeExecutable: found.path, cwd: noFolder(), env: sdkEnv(env, found, by), settingSources: [], persistSession: false, settings: { ...by?.settings, fastMode: true } };
  const session = query({ prompt: idle(), options });
  try {
    return await within(ask(session), ASK_MS);
  } finally {
    stop.abort();
    session.close();
  }
}

/** Its models; null, they couldn't be listed. */
function listModels(found: Found, env: Record<string, string>): Promise<AgentModel[] | null> {
  const list = async (session: Query) => {
    const [listed, initialized] = await Promise.all([session.supportedModels(), session.initializationResult()]);
    const fast = !NO_FAST.has(Initialized.safeParse(initialized).data?.fast_mode_disabled_reason ?? "");
    return listed.length ? labels(Listed.parse(listed), fast) : null;
  };
  return asked(found, env, list).catch(() => null);
}

/** How much of its plan is used: its 5-hour and weekly limits, and a model's own weekly one where any of it is. */
async function readUsage(found: Found, env: Record<string, string>): Promise<Usage["limits"]> {
  const said = await asked(found, env, (session) => session.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }));
  const limits = RateLimits.safeParse(said.rate_limits).data;
  const limit = (name: string, of: z.infer<typeof Limit> | undefined) => {
    // Not its decimal, which can be just under 100 for an account that's used it all.
    const used = of?.utilization ?? of?.utilization_precise;
    return used === undefined ? [] : [{ name, used, resetsAt: of?.resets_at ? Date.parse(of.resets_at) : null }];
  };
  return [...limit("5-hour", limits?.five_hour), ...limit("Weekly", limits?.seven_day), ...(limits?.model_scoped ?? []).filter((m) => (m.utilization ?? 0) > 0).flatMap((m) => limit(`Weekly, ${m.display_name}`, m))];
}

/**
 * Whether it's signed in as replies are run, with none of the user's settings (`--setting-sources=`: told of those, it says it's
 * signed in by a key there that replies would never have): by its own login, else by what its settings sign it in with (`by`).
 */
async function status(file: string, env: Record<string, string>, home: string | undefined, by: SettingsSignIn | null) {
  const args = ["--setting-sources=", ...(by && Object.keys(by.settings).length > 0 ? ["--settings", JSON.stringify(by.settings)] : []), "auth", "status"];
  // Signed out, it says so and exits 1.
  const said = await exec(file, args, { env: { ...loginEnv(env, home), ...by?.env }, timeout: ASK_MS }).then((done) => done.stdout, (error: unknown) => (error instanceof ExecError ? error.stdout : ""));
  const read = parseAs(said, Status);
  if (!read) throw new Error("Claude Code didn't say whether it's signed in.");
  return read;
}

/** How it's signed in: its plan ("Claude Max"), and whose where that's an organization's. */
function howOf({ subscriptionType: plan, orgName, authMethod }: z.infer<typeof Status>): string {
  if (!plan) return `Signed in (${authMethod ?? "Claude"})`;
  return `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)}${orgName && SHARED_PLANS.has(plan) ? ` (${orgName})` : ""}`;
}

export const claudeCode: Agent = {
  id: "claude-code",
  name: "Claude Code",
  recommended: true,
  accounts: true,
  // Not in a terminal, its sign-in opens the browser itself, says the page in case it didn't, and waits for it.
  async signIn({ env, home, signal, going }) {
    const file = candidates(env).find(isProgram);
    if (!file) throw notHere("Claude Code");
    going("browser");
    await runSignIn("Claude Code", file, ["auth", "login"], { env: loginEnv(env, home), signal });
  },
  async look(env, home) {
    const file = candidates(env).find(isProgram);
    if (!file) return "missing";
    const own = await status(file, env, home, null);
    // Its own login first: a plan's never swapped for a key in its settings, which costs money.
    const by = own.loggedIn ? null : await settingsSignIn(home);
    const now = by ? await status(file, env, home, by) : own;
    if (!now.loggedIn) return "signed-out";
    const found: Found = { path: file, how: by ? "Signed in by Claude Code's settings" : howOf(now), ...(now.email && { account: now.email }), ...(home && { home }), ...(by && { bySettings: true }) };
    return { found, models: await listModels(found, env) };
  },
  fallback: FALLBACK,
  usage: readUsage,
  async run(found, turn) {
    try {
      await runTurn(found, turn);
    } catch (error) {
      // A conversation Claude Code no longer has (its first turn failed before it was saved): a new one, told what's been said.
      if (!turn.session || turn.signal.aborted || !/No conversation found with session ID/i.test(messageOf(error))) throw error;
      throw new StuckConversation(messageOf(error));
    }
  },
};
