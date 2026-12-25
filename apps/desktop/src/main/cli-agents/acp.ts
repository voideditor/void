import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { SAID_NO } from "../../shared/saidNo";
import { NO_IMAGE } from "../agent/stream";
import { agentIdentity } from "../identity";
import { asText, parseAs } from "../json";
import { userShell } from "../shellEnv";
import { conductorCopies, isProgram, pathDirs } from "../which";
import { stdioServer } from "./bridge";
import { CursorReply } from "./cursor";
import { notHandled, onServer, RpcProcess, within, type Json, type Said } from "./rpc";
import { agentEnv, Calls, messageOf, notHere, notSignedIn, promptParts, saidBy, signInAgain, standIns, stopped, type Agent, type AgentModel, type AgentTurn, type Call, type Found, type Levels, type SignIn } from "./types";

/**
 * Agents that speak the Agent Client Protocol (agentclientprotocol.com has it all), as the ACP registry, Conductor and
 * Paradev run them: the program the user installed and signed in to, started as its ACP server, one per turn, in the
 * chat's worktree. Its own tools stay: ACP has no way to turn them off. Nor can a turn take a message in as it goes (it isn't
 * `steerable`): ACP v1 has only session/cancel, and Cursor speaks v1 even offered v2, whose preview allows it (Dec 22).
 */

interface AcpSpec {
  id: string;
  name: string;
  /** Looked for on PATH and where installers put programs. */
  programs: string[];
  /** What starts its ACP server. */
  args: string[];
  /** More places its program might be (Conductor's copies), newest first. */
  places?: () => string[];
  /** How it's signed in, for Settings ("Google account"). */
  how: string;
  /** What signs it in, run in a terminal, where it has no way of its own over ACP: the command its docs give ("cursor-agent login"). */
  login?: string;
  /** Variables that'd sign it in some other way than its own login. */
  drop?: string[];
  /**
   * What has it start in a folder it hasn't been told to trust, where it otherwise won't (Cursor, since Dec 2026). Given only in the
   * empty folder it's looked for in: whether to trust a project's is the user's to say, in the agent.
   */
  trust?: string[];
}

/** Other agents' variables: never passed on. */
const OTHERS = ["CLAUDE", "ANTHROPIC_", "CODEX_"];
const ASK_MS = 30_000;
const CANCEL_MS = 3000;
/** What the user's asked to allow, by the kind of the agent's own call. */
const ASKS = new Map([["execute", "Run command"], ["edit", "Edit files"], ["delete", "Edit files"], ["move", "Edit files"]]);

const Capabilities = z.object({
  loadSession: z.boolean().optional(),
  promptCapabilities: z.object({ image: z.boolean().optional() }).nullish().catch(null),
  mcpCapabilities: z.object({ http: z.boolean().optional() }).optional(),
  sessionCapabilities: z.object({ resume: z.unknown().optional() }).optional(),
  _meta: z.object({ antigravity: z.object({ systemPrompt: z.object({ append: z.boolean().optional() }).optional() }).optional() }).optional(),
});
type Capabilities = z.infer<typeof Capabilities>;
const Initialized = z.object({ protocolVersion: z.number(), agentCapabilities: Capabilities.default({}) });
const ConfigOption = z.object({ id: z.string(), category: z.string().optional(), currentValue: z.string().optional(), options: z.array(z.object({ value: z.string(), name: z.string().optional() })).default([]) });
type ConfigOption = z.infer<typeof ConfigOption>;
/** What setting a config option answers: the session's options as they are now, where it says them in a shape we read. */
const ConfigSet = z.object({ configOptions: z.array(ConfigOption).optional() }).nullish().catch(null);
const Models = z.object({ availableModels: z.array(z.object({ modelId: z.string(), name: z.string().optional() })).default([]), currentModelId: z.string().optional() });
const Session = z.object({ sessionId: z.string().optional(), configOptions: z.array(ConfigOption).default([]), models: Models.nullish() });
type Session = z.infer<typeof Session>;
const Text = z.object({ type: z.string(), text: z.string().optional() });
const ToolCall = z.object({
  toolCallId: z.string(), name: z.string().optional(), title: z.string().optional(), kind: z.string().optional(), status: z.string().optional(),
  rawInput: z.unknown().optional(), args: z.unknown().optional(), rawOutput: z.unknown().optional(),
  // A "diff" part: an edit's file, as it was (none, a new one) and as it is now.
  content: z.array(z.object({ type: z.string(), content: Text.optional(), path: z.string().optional(), oldText: z.string().nullish().catch(null), newText: z.string().optional().catch((): undefined => {}) })).nullish(),
});
type ToolCall = z.infer<typeof ToolCall>;
const Update = z.discriminatedUnion("sessionUpdate", [
  z.object({ sessionUpdate: z.literal("agent_message_chunk"), content: Text }),
  // A tool update rules out replay even when its details aren't in a shape we display.
  z.looseObject({ sessionUpdate: z.enum(["tool_call", "tool_call_update"]) }),
]);
const SessionUpdate = z.object({ sessionId: z.string(), update: Update });
const Permission = z.object({ toolCall: ToolCall, options: z.array(z.object({ optionId: z.string(), kind: z.string().optional() })) });
const Fields = z.record(z.string(), z.unknown()).catch({});
type Fields = z.infer<typeof Fields>;

function server(spec: AcpSpec, at: { found: Found; cwd: string; env: Record<string, string> }): RpcProcess {
  return new RpcProcess({ name: spec.name, file: at.found.path, args: at.found.args ?? spec.args, cwd: at.cwd, env: agentEnv(at.env, [...OTHERS, ...(spec.drop ?? [])]) });
}

async function initialize(acp: RpcProcess): Promise<Capabilities> {
  const params = { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: agentIdentity() };
  return (await acp.request({ method: "initialize", params, schema: Initialized })).agentCapabilities;
}

const modelOption = (session: Session) => session.configOptions.find((o) => o.category === "model" || o.id === "model");
/** How hard the session's model thinks, where the agent lets it be set (OpenCode's variants, Hermes' reasoning effort). */
const thoughtOption = (options: ConfigOption[]) => options.find((o) => o.category === "thought_level");
/** Its levels, and (where `current` is the model's own, a session's first) its default. */
const levelsOf = (option: ConfigOption, current: boolean): Levels => ({ efforts: option.options.map((o) => o.value), ...(current && option.currentValue ? { defaultEffort: option.currentValue } : {}) });

/** The turn's session, resumed (without its history replayed) or loaded; else, or if the agent no longer has it, a new one. */
async function openSession(acp: RpcProcess, at: { spec: AcpSpec; turn: AgentTurn; capabilities: Capabilities; settings: Record<string, Json> }): Promise<{ id: string; session: Session; fresh: boolean }> {
  const id = at.turn.session;
  if (id) {
    for (const way of [at.capabilities.sessionCapabilities?.resume ? "session/resume" : "", at.capabilities.loadSession ? "session/load" : ""].filter(Boolean)) {
      const session = await acp.request({ method: way, params: { sessionId: id, ...at.settings }, schema: Session.nullable() }).catch((cause: unknown) => (acp.failure ? Promise.reject(acp.failure) : new Error(messageOf(cause))));
      if (!(session instanceof Error)) return { id, session: session ?? Session.parse({}), fresh: false };
    }
  }
  const session = await acp.request({ method: "session/new", params: at.settings, schema: Session });
  if (!session.sessionId) throw new Error(`${at.spec.name} didn't start a conversation.`);
  return { id: session.sessionId, session, fresh: true };
}

/** Picks the turn's model: a config option of the session's, or one of its models. Gives the session's config options, as picking it made them. */
async function pickModel(acp: RpcProcess, at: { spec: AcpSpec; sessionId: string; session: Session; model: string }): Promise<ConfigOption[]> {
  const option = modelOption(at.session);
  const models = at.session.models;
  const before = at.session.configOptions;
  if (!at.model || option?.currentValue === at.model || models?.currentModelId === at.model) return before;
  if (option?.options.some((o) => o.value === at.model)) {
    const set = await acp.request({ method: "session/set_config_option", params: { sessionId: at.sessionId, configId: option.id, value: at.model }, schema: ConfigSet });
    return set?.configOptions ?? before;
  }
  if (models?.availableModels.some((m) => m.modelId === at.model)) {
    await acp.request({ method: "session/set_model", params: { sessionId: at.sessionId, modelId: at.model }, schema: z.unknown() });
    return before;
  }
  if (option ?? models) throw new Error(`${at.spec.name} doesn't offer the model ${at.model} to this account now: pick another one.`);
  return before;
}

/** Tells the session how hard to think, where the agent offers the effort picked; says the model's levels as the session has them. */
async function pickEffort(acp: RpcProcess, at: { sessionId: string; options: ConfigOption[]; turn: AgentTurn; fresh: boolean }): Promise<void> {
  const option = thoughtOption(at.options);
  at.turn.learned?.(option ? levelsOf(option, at.fresh) : { efforts: [] });
  if (!option) return;
  const { effort } = at.turn;
  if (!effort || effort === option.currentValue || !option.options.some((o) => o.value === effort)) return;
  await acp.request({ method: "session/set_config_option", params: { sessionId: at.sessionId, configId: option.id, value: effort }, schema: z.unknown() });
}

/** Where it works, the app's MCP server (over HTTP where the agent takes that, else carried over stdio), and its system prompt, where it takes one. */
function sessionSettings(turn: AgentTurn, capabilities: Capabilities): { settings: Record<string, Json>; inSystemPrompt: boolean } {
  const inSystemPrompt = capabilities._meta?.antigravity?.systemPrompt?.append === true;
  const { mcp } = turn;
  const http = capabilities.mcpCapabilities?.http;
  const mcpServers: Json[] = !mcp ? [] : [http ? { type: "http", name: mcp.name, url: mcp.url, headers: [{ name: "Authorization", value: `Bearer ${mcp.token}` }] } : { name: mcp.name, ...stdioServer(mcp) }];
  return { inSystemPrompt, settings: { cwd: turn.cwd, mcpServers, _meta: inSystemPrompt ? { antigravity: { systemPrompt: { append: turn.system } } } : null } };
}

/** How an agent says it's signed out, whatever its words. */
const SIGNED_OUT = /authenticat|not logged in|sign in|log in/i;

function userError(spec: AcpSpec, cause: unknown): Error {
  const message = messageOf(cause);
  if (SIGNED_OUT.test(message)) return new Error(`${signInAgain(spec.name)} (${message})`);
  if (/quota|resource.?exhausted|rate.?limit|usage limit/i.test(message)) return new Error(`You've hit your plan's ${spec.name} limit: ${message}`);
  return new Error(saidBy(spec.name, message));
}

type Described = Call & { input: Fields };

const str = (value: unknown) => (typeof value === "string" ? value : "");
/** Antigravity names the tool; others' titles do ("Run mcp_void_run_tests"). */
const toolName = (call: ToolCall) => call.name ?? /^Run (\S+)$/.exec(call.title ?? "")?.[1] ?? call.title ?? call.kind ?? "tool";

/** A call's tool (an MCP tool's without its `mcp_<server>_` prefix, or one called through call_mcp_tool), its server and arguments. */
function describe(call: ToolCall, mcp: string | null): Described {
  const name = toolName(call);
  const input = Object.fromEntries(Object.entries(Fields.parse(call.rawInput ?? call.args)).filter(([key]) => key !== "toolSummary"));
  if (name === "call_mcp_tool") {
    const args = str(input.Arguments);
    return { name: str(input.ToolName), server: str(input.ServerName), input: parseAs(args || "{}", Fields) ?? { arguments: args } };
  }
  const ours = mcp && `mcp_${mcp.replace(/[^A-Za-z0-9_]/g, "_")}_`;
  if (ours && name.startsWith(ours)) return { name: name.slice(ours.length), server: mcp, input };
  const [, server = null, tool = name] = /^mcp_([^_]+)_(.+)$/.exec(name) ?? [];
  return { name: tool, server, input: { ...input, ...diffsOf(call) } };
}

/** An edit's files as it was and is (its "diff" parts), for its line counts beside its call (renderer/toolLines.ts). */
function diffsOf(call: ToolCall): { diffs?: { path: string; oldText: string; newText: string }[] } {
  const diffs = (call.content ?? []).flatMap((part) => (part.type === "diff" && part.newText !== undefined ? [{ path: part.path ?? "", oldText: part.oldText ?? "", newText: part.newText }] : []));
  return diffs.length ? { diffs } : {};
}

/** What a finished call gave back: its text, else what it did to files, else its raw output. */
function outputOf(call: ToolCall): string {
  const parts = (call.content ?? []).map((part) => (part.type === "diff" && part.path ? `Modified ${part.path}` : (part.content?.text ?? "")));
  return parts.filter(Boolean).join("\n") || asText(call.rawOutput) || (call.status === "failed" ? "Failed." : "Done.");
}

function askFor(call: ToolCall, described: Described): { tool: string; summary: string } {
  if (described.server) return { tool: "Use tool", summary: `${described.server}: ${described.name}` };
  return { tool: ASKS.get(call.kind ?? "") ?? described.name, summary: str(described.input.CommandLine) || (call.title ?? described.name) };
}

const failed = (call: ToolCall) => {
  const exit = Fields.parse(call.rawOutput).exit_code;
  return call.status === "failed" || (typeof exit === "number" && exit !== 0);
};

/** One turn on its own server: the session's updates into events, its asks to the user. */
class AcpTurn {
  private sessionId: string | null = null;
  /** Updates before the prompt (a loaded session's history, replayed) aren't this turn's. */
  private live = false;
  private readonly cursor: CursorReply | null;
  private readonly calls: Calls<Described>;
  /** Calls the user didn't allow: each ends saying so (SAID_NO), whatever the agent says of it. */
  private readonly declined = new Set<string>();
  private readonly acp: RpcProcess;

  constructor(
    private readonly spec: AcpSpec,
    found: Found,
    private readonly turn: AgentTurn,
  ) {
    this.cursor = spec.id === "cursor-agent" ? new CursorReply(turn) : null;
    this.calls = new Calls(turn.emit);
    this.acp = server(spec, { found, cwd: turn.cwd, env: turn.env });
    this.acp.onNotification = (said) => this.updated(said);
    this.acp.onRequest = (said) => this.permission(said);
  }

  async run(): Promise<void> {
    const { acp, turn } = this;
    // Cancelled, the agent ends the turn; if it doesn't soon, or it hasn't started, it's stopped.
    const cancel = () => {
      if (this.sessionId && this.live) acp.notify({ method: "session/cancel", params: { sessionId: this.sessionId } });
      return this.live;
    };
    await onServer(acp, turn.signal, { cancel, graceMs: CANCEL_MS }, async () => {
      try {
        await this.converse();
        this.calls.endAll(turn.signal.aborted ? "Stopped." : "Done.");
      } catch (error) {
        this.calls.endAll(turn.signal.aborted ? "Stopped." : "Failed.");
        if (!turn.signal.aborted) throw userError(this.spec, error);
      }
    });
  }

  /** Opens the session, picks the model, and sends the prompt: its answer ends the turn. */
  private async converse(): Promise<void> {
    const { acp, spec, turn } = this;
    const capabilities = await initialize(acp);
    const { settings, inSystemPrompt } = sessionSettings(turn, capabilities);
    const { id, session, fresh } = await openSession(acp, { spec, turn, capabilities, settings });
    this.sessionId = id;
    if (!turn.ephemeral) turn.emit({ type: "session", id });
    const options = await pickModel(acp, { spec, sessionId: id, session, model: turn.model });
    await pickEffort(acp, { sessionId: id, options, turn, fresh });
    // Where its system prompt can't take it, the app's goes before the conversation's first message.
    const preface = fresh && !inSystemPrompt && turn.system ? [{ type: "text", text: `<system-instructions>\n${turn.system}\n</system-instructions>` }] : [];
    const content = promptParts(turn.prompt).map((part) => part.type === "image" && !capabilities.promptCapabilities?.image ? { type: "text", text: NO_IMAGE } : part);
    const params = { sessionId: id, prompt: [...preface, ...content] };
    const send = () => acp.request({ method: "session/prompt", params, schema: z.unknown() });
    this.live = true;
    if (this.cursor) await this.cursor.prompt(send);
    else await send();
  }

  private updated(said: Said): void {
    const note = SessionUpdate.safeParse(said.params);
    if (said.method !== "session/update" || !note.success || !this.live || note.data.sessionId !== this.sessionId) return;
    const update = note.data.update;
    if (update.sessionUpdate === "agent_message_chunk") {
      const delta = update.content.text ?? "";
      if (!this.cursor) return this.turn.emit({ type: "text", delta });
      if (update.content.type !== "text") this.cursor.activity();
      return this.cursor.text(delta);
    }
    this.cursor?.activity();
    const parsed = ToolCall.safeParse(update);
    if (!parsed.success) return;
    const call = parsed.data;
    this.start(call);
    if (call.status !== "completed" && call.status !== "failed") return;
    const ended = this.declined.has(call.toolCallId) ? { output: SAID_NO.declined, error: true } : { output: outputOf(call), error: failed(call) };
    this.calls.end(call.toolCallId, ended);
  }

  /** Reports a call's start, once; gives what it is. */
  private start(call: ToolCall): Described {
    return this.calls.start(call.toolCallId, describe(call, this.turn.mcp?.name ?? null));
  }

  private async permission(said: Said): Promise<Json> {
    if (said.method !== "session/request_permission") throw notHandled(said.method);
    this.cursor?.activity();
    const { toolCall, options } = Permission.parse(said.params);
    const described = this.start(toolCall);
    // The app's own tools ask the user themselves.
    const allowed = described.server === this.turn.mcp?.name || (await this.turn.approve({ id: toolCall.toolCallId, ...askFor(toolCall, described) }));
    if (!allowed) this.declined.add(toolCall.toolCallId);
    const [once, always] = allowed ? ["allow_once", "allow_always"] : ["reject_once", "reject_always"];
    const option = this.turn.signal.aborted ? undefined : (options.find((o) => o.kind === once) ?? options.find((o) => o.kind === always));
    return { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } };
  }
}

/** What a new session offers the account: its models, its default first. Throws when the program isn't this agent's ACP server, or isn't signed in. */
async function probe(spec: AcpSpec, found: Found, env: Record<string, string>): Promise<AgentModel[]> {
  const { trust, ...rest } = spec;
  return probeOnce(spec, found, env).catch((cause: unknown) => {
    if (!trust || !/workspace trust/i.test(messageOf(cause))) throw cause;
    return probeOnce({ ...rest, args: [...spec.args, ...trust] }, found, env);
  });
}

async function probeOnce(spec: AcpSpec, found: Found, env: Record<string, string>): Promise<AgentModel[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `void-${spec.id}-`));
  const acp = server(spec, { found, cwd: dir, env });
  try {
    const session = await within(initialize(acp).then(() => acp.request({ method: "session/new", params: { cwd: dir, mcpServers: [] }, schema: Session })), ASK_MS);
    const option = modelOption(session);
    const models: AgentModel[] = option ? option.options.map((o) => ({ id: o.value, label: o.name ?? o.value })) : (session.models?.availableModels ?? []).map((m) => ({ id: m.modelId, label: m.name ?? m.modelId }));
    const current = option?.currentValue ?? session.models?.currentModelId;
    // How hard it thinks is said for the model the session's on only: others' are learned from turns with them. (Switching
    // to them here would make the last one the agent's own default: OpenCode starts its next session on it.)
    const thought = thoughtOption(session.configOptions);
    const levels = thought ? levelsOf(thought, true) : {};
    // One with no models of its own to pick runs its default.
    if (!models.length) return [{ id: "", label: "Default", ...levels }];
    return models.map((m) => (m.id === current ? { ...m, ...levels } : m)).sort((a, b) => Number(b.id === current) - Number(a.id === current));
  } finally {
    await acp.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Where its program might be: on PATH, where installers put programs, and the spec's own places. */
function candidates(spec: AcpSpec, env: Record<string, string>): string[] {
  const checks = standIns(spec.programs);
  if (checks) return checks;
  const home = os.homedir();
  const dirs = [...pathDirs(env.PATH), path.join(home, ".local/bin"), path.join(home, ".npm-global/bin"), path.join(home, ".bun/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  return [...spec.programs.flatMap((name) => dirs.map((dir) => path.join(dir, name))), ...(spec.places?.() ?? [])];
}

/**
 * A way it signs in, as its initialize's authMethods say (ACP's v1 shape, or v2's `methodId` and `env` as a list): itself,
 * asked to (`agent`, the type of one with none); or in a terminal, its program run as it's started for ACP, with `args` after.
 */
const AuthMethod = z.object({
  id: z.string().optional(),
  methodId: z.string().optional(),
  type: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.union([z.record(z.string(), z.string()), z.array(z.object({ name: z.string(), value: z.string() }))]).optional(),
});
type AuthMethod = z.infer<typeof AuthMethod>;
const SignInWays = z.object({ authMethods: z.array(AuthMethod).catch([]).default([]) });
const idOf = (way: AuthMethod) => way.methodId ?? way.id ?? "";
const envOf = (way: AuthMethod): Record<string, string> => (Array.isArray(way.env) ? Object.fromEntries(way.env.map((v) => [v.name, v.value])) : (way.env ?? {}));

/** The ways it signs in, as it says starting, told it can be run in a terminal too (Settings shows one). */
async function signInWays(acp: RpcProcess): Promise<AuthMethod[]> {
  const params = { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, auth: { terminal: true } }, clientInfo: agentIdentity() };
  return (await acp.request({ method: "initialize", params, schema: SignInWays })).authMethods;
}

/** What's run in a terminal to sign in: its program as ACP says to run it (`way`), else its command (`login`); none, neither. */
function terminalRun(spec: AcpSpec, file: string, way: AuthMethod | undefined, env: Record<string, string>) {
  if (way) return { file, args: [...spec.args, ...(way.args ?? [])], env: { ...env, ...envOf(way) } };
  return spec.login ? inShell(spec.login, env) : null;
}

/** `command` as the user's shell runs it, from their PATH, in a terminal (a spec's `login`). */
const inShell = (command: string, env: Record<string, string>) =>
  process.platform === "win32" ? { file: "cmd.exe", args: ["/d", "/s", "/c", command], env } : { file: userShell, args: ["-l", "-c", command], env };

/**
 * Its own sign-in: asked of it over ACP, where it signs itself in (in the browser, as a rule); else in a terminal Settings
 * shows, its program run as ACP has it say, or its command (`login`). Its own app (`gemini`, say) stays open signed in:
 * looked at meanwhile, signed in ends it. Stopped, it's ended.
 */
async function signInTo(spec: AcpSpec, { env, signal, going, terminal }: SignIn): Promise<void> {
  const file = [...new Set(candidates(spec, env))].find(isProgram);
  if (!file) throw notHere(spec.name);
  signal.throwIfAborted();
  const found: Found = { path: file, how: spec.how };
  const acp = server(spec, { found, cwd: os.tmpdir(), env });
  const stop = () => void acp.stop();
  signal.addEventListener("abort", stop, { once: true });
  let ways: AuthMethod[];
  try {
    ways = await within(signInWays(acp), ASK_MS);
    const own = ways.find((way) => (way.type ?? "agent") === "agent" && idOf(way));
    if (own) {
      going("browser");
      await acp.request({ method: "authenticate", params: { methodId: idOf(own) }, schema: z.unknown() });
      return;
    }
  } catch (error) {
    throw signal.aborted ? stopped() : notSignedIn(spec.name, messageOf(error));
  } finally {
    signal.removeEventListener("abort", stop);
    await acp.stop();
  }
  const run = terminalRun(spec, file, ways.find((way) => way.type === "terminal"), agentEnv(env, [...OTHERS, ...(spec.drop ?? [])]));
  if (!run) throw new Error(`${spec.name} signs in in a terminal: sign in to it there, then sign in here again.`);
  going("terminal");
  const exit = await terminal({ ...run, done: () => probe(spec, found, env).then(() => true, () => false) });
  if (exit !== 0) throw notSignedIn(spec.name);
}

/** An ACP agent: found where its program is installed and a session can be started with the user's login. */
function acpAgent(spec: AcpSpec): Agent {
  return {
    id: spec.id,
    name: spec.name,
    signIn: (signIn) => signInTo(spec, signIn),
    async look(env) {
      const files = [...new Set(candidates(spec, env))].filter(isProgram);
      if (files.length === 0) return "missing";
      const failures: unknown[] = [];
      for (const file of files) {
        const found: Found = { path: file, how: spec.how };
        // A program of the same name that isn't the agent, or one signed out: the next place.
        const models = await probe(spec, found, env).catch((cause: unknown) => void failures.push(cause));
        if (models) return { found, models };
      }
      if (failures.some((cause) => SIGNED_OUT.test(messageOf(cause)))) return "signed-out";
      throw new Error(messageOf(failures.at(-1)));
    },
    fallback: [{ id: "", label: "Default" }],
    async run(found, turn) {
      turn.signal.throwIfAborted();
      await new AcpTurn(spec, found, turn).run();
    },
  };
}

/** Every agent in the ACP registry (and Conductor's and Paradev's) that runs from a program the user installs. */
const SPECS: AcpSpec[] = [
  {
    id: "antigravity",
    name: "Antigravity",
    programs: ["agy", "antigravity"],
    // A worker process per session, which HTTP MCP servers need.
    args: ["acp", "--process-per-session"],
    places: () => conductorCopies("acp-providers/antigravity", `${process.platform}-${process.arch}/antigravity`),
    how: "Google account",
    login: "agy",
    drop: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_"],
  },
  { id: "gemini-cli", name: "Gemini CLI", programs: ["gemini"], args: ["--acp"], how: "Gemini CLI's sign-in", login: "gemini" },
  { id: "copilot-cli", name: "GitHub Copilot", programs: ["copilot"], args: ["--acp"], how: "GitHub Copilot plan", login: "copilot" },
  { id: "cursor-agent", name: "Cursor", programs: ["cursor-agent"], args: ["acp"], how: "Cursor plan", login: "cursor-agent login", trust: ["--trust"] },
  { id: "opencode-cli", name: "OpenCode", programs: ["opencode"], args: ["acp"], places: () => conductorCopies("opencode", "opencode"), how: "OpenCode's providers", login: "opencode auth login" },
  { id: "muse-code", name: "Muse Code", programs: ["muse"], args: ["acp"], places: () => conductorCopies("muse", "muse"), how: "Meta account", login: "muse" },
  { id: "droid", name: "Factory Droid", programs: ["droid"], args: ["exec", "--output-format", "acp-daemon"], how: "Factory account", login: "droid" },
  { id: "amp-cli", name: "Amp", programs: ["amp-acp"], args: [], how: "Amp account" },
  { id: "qwen-code", name: "Qwen Code", programs: ["qwen"], args: ["--acp"], how: "Qwen Code's sign-in", login: "qwen" },
  { id: "kimi-cli", name: "Kimi Code", programs: ["kimi"], args: ["acp"], how: "Kimi account", login: "kimi" },
  { id: "kiro-cli", name: "Kiro", programs: ["kiro-cli"], args: ["acp"], how: "Kiro account", login: "kiro-cli login" },
  { id: "goose", name: "goose", programs: ["goose"], args: ["acp"], how: "goose's providers", login: "goose configure" },
  { id: "cline", name: "Cline", programs: ["cline"], args: ["--acp"], how: "Cline account", login: "cline auth" },
  { id: "mistral-vibe", name: "Mistral Vibe", programs: ["vibe-acp"], args: [], how: "Mistral account", login: "vibe" },
  { id: "grok-cli", name: "Grok Build", programs: ["grok"], args: ["agent", "stdio"], how: "xAI account", login: "grok" },
  { id: "devin", name: "Devin", programs: ["devin"], args: ["acp"], how: "Devin account", login: "devin" },
  { id: "pi-cli", name: "Pi", programs: ["pi-acp"], args: [], how: "Pi's providers" },
  { id: "auggie", name: "Auggie", programs: ["auggie"], args: ["--acp"], how: "Augment account", login: "auggie login" },
  { id: "junie", name: "Junie", programs: ["junie"], args: ["--acp=true"], how: "JetBrains account", login: "junie" },
  { id: "qoder-cli", name: "Qoder", programs: ["qodercli"], args: ["--acp"], how: "Qoder account", login: "qodercli" },
  { id: "kilo-cli", name: "Kilo", programs: ["kilocode", "kilo"], args: ["acp"], how: "Kilo account", login: "kilocode" },
  { id: "codebuddy", name: "CodeBuddy", programs: ["codebuddy"], args: ["--acp"], how: "CodeBuddy account", login: "codebuddy" },
  { id: "gitlab-duo", name: "GitLab Duo", programs: ["duo"], args: ["acp"], how: "GitLab account", login: "duo" },
  { id: "cortex-code", name: "Cortex Code", programs: ["cortex"], args: ["acp", "serve"], how: "Snowflake account", login: "cortex" },
  { id: "poolside-cli", name: "Poolside", programs: ["pool"], args: ["acp"], how: "Poolside account", login: "pool" },
  { id: "stakpak", name: "Stakpak", programs: ["stakpak"], args: ["acp"], how: "Stakpak account", login: "stakpak" },
  { id: "vtcode", name: "VT Code", programs: ["vtcode"], args: ["acp"], how: "VT Code's providers", login: "vtcode" },
  { id: "hermes", name: "Hermes", programs: ["hermes"], args: ["acp"], how: "Hermes account", login: "hermes" },
  { id: "openhands", name: "OpenHands", programs: ["openhands"], args: ["acp"], how: "OpenHands' providers", login: "openhands" },
];

export const ACP_AGENTS: Agent[] = SPECS.map(acpAgent);
