import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { MCPClient, MCPTransport } from "@ai-sdk/mcp";
import type { Tool, ToolExecutionOptions, ToolSet } from "ai";
import { SAID_NO } from "../../shared/saidNo";
import type { PluginInfo, PluginStatus, ToolPermission } from "../../shared/types";
import { APP_NAME, APP_VERSION } from "../identity";
import { emit } from "../ipc";
import { shellEnv } from "../shellEnv";
import { timeLimited } from "../timeLimit";
import { cancelled, listenForCallback, pluginOAuth, type SignIn } from "./auth";
import { isLarge, listing, titleOf, toldOf, type Definition } from "./listing";
import { curatedLook, type Built } from "./registry";
import type { PluginStore, SavedPlugin } from "./store";

const mock = process.argv.includes("--mock-ai");
const CLOSE_UNUSED_AFTER = 5 * 60_000;
/** A reply goes on without a server not ready by then; it keeps connecting, for the next. */
const REPLY_WAITS = 10_000;
/** A package's first run downloads it. */
const CONNECT_TIMEOUT = { remote: 30_000, package: 180_000 };
/** Connected, a server says at once which tools it has. */
const LIST_TIMEOUT = 30_000;
/** A tool's call can be slow for good reason (a build, a crawl): as long as a command can have (agent/shell.ts), once it's allowed. */
const CALL_TIMEOUT = 600_000;
const RETRY_FAILED_AFTER = 60_000;

/** The MCP SDK's transports are the client's too, but for how each SDK types what the other leaves out. */
type Transport = Pick<MCPTransport, "start" | "send" | "close">;

interface Live {
  client: MCPClient;
  definitions: Definition[];
  tools: ReturnType<MCPClient["toolsFromDefinitions"]>;
  /** The replies using it: with none, it's closed once it's gone unused a while. */
  users: number;
  /** Its tools' calls under way, any reply's. */
  calls: number;
  idle?: NodeJS.Timeout;
}

/** How a plugin is (PluginStatus), with what's held while it's so. */
type Conn =
  | { state: "connecting"; pending: Promise<Live | null> }
  | { state: "connected"; live: Live }
  | { state: "signing-in"; abort: AbortController }
  | Extract<PluginStatus, { state: "sign-in" | "keys" }>
  | { state: "failed"; error: string; at: number };

/** How a server's reached: over SSE (an address that doesn't take streamable HTTP), and with a plain initialize (legacy). */
type How = { sse: boolean; legacy: boolean };
/** What connecting saw: its server turning the app away, and how to exchange the code a sign-in brings back. */
type Seen = { turnedAway: boolean; finishAuth?: (code: string) => Promise<void> };
type Outcome = { state: "ready"; client: MCPClient } | Extract<Conn, { state: "sign-in" | "keys" | "failed" }>;

/** Asks whether a plugin's tool call may run: no, yes, or from now on ("always"). */
export type Approver = (toolCallId: string, tool: string, summary: string, plugin: { action: string; input: string }) => Promise<boolean | "always">;

const failed = (error: string): Extract<Conn, { state: "failed" }> => ({ state: "failed", error, at: Date.now() });
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isAbort = (error: unknown): error is Error => error instanceof Error && error.name === "AbortError";
/** "ENOENT", say, or an HTTP status: the error's code and its cause's. */
const codesOf = (error: unknown) =>
  [error, error instanceof Error ? error.cause : null].map((e) => (typeof e === "object" && e !== null && "code" in e ? String(e.code) : "")).join(" ");
/** Unless the user's chosen, a tool runs without asking only if it says it only reads. */
const defaultPermission = (tool: Definition): ToolPermission => (tool.annotations?.readOnlyHint === true ? "allow" : "ask");
/** A package runs with the user's shell's environment; checks (--mock-ai) give theirs. */
const env = async () => (mock ? Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)) : shellEnv());

/** Its plugin's and its own name, in what providers take: 64 of letters, digits, _ and -. */
function modelName(pluginId: string, tool: string): string {
  const name = `mcp__${pluginId}__${tool}`.replace(/[^A-Za-z0-9_-]/g, "_");
  return name.length <= 64 ? name : `${name.slice(0, 57)}_${createHash("sha1").update(name).digest("hex").slice(0, 6)}`;
}

/** As the page shows it: its tools once it's connected. */
function statusOf(conn: Conn | undefined, chosen: SavedPlugin["tools"]): PluginStatus {
  const tool = (t: Definition) => ({ name: t.name, title: titleOf(t), description: t.description ?? "", permission: chosen[t.name] ?? defaultPermission(t) });
  if (conn?.state === "connected") return { state: "connected", tools: conn.live.definitions.map(tool) };
  if (!conn || conn.state === "connecting" || conn.state === "signing-in") return { state: conn?.state ?? "connecting" };
  return conn;
}

/** Why connecting failed, in a line: made plain where it's one of the usual ones. */
function reason(error: unknown, { transport }: Built): string {
  const message = messageOf(error);
  const said = `${codesOf(error)} ${message}`;
  if (/timed out after/.test(message)) return "It took too long to answer.";
  if (transport.kind === "stdio") {
    if (said.includes("ENOENT")) return `${transport.command} isn’t installed on this computer.`;
    if (/connection closed|closed before|not connected/i.test(message)) return "Its command stopped before it was ready. Run it in a terminal to see why.";
  } else if (/fetch failed|ECONNREFUSED|ENOTFOUND/.test(said)) return `Couldn’t reach ${new URL(transport.url).host}.`;
  return message.replace(/^MCP(?:Client)?Error: /, "") || "It couldn’t be reached.";
}

/**
 * Another try past a refusal: an address that doesn't take streamable HTTP, with SSE, as other apps' settings don't always say
 * which it takes; a refused protocol version, with a plain initialize and no version discovery first, as some servers (Mastra's
 * docs server) take discovery as a switch to the newest version, then refuse the rest.
 */
function retry(error: unknown, { transport }: Built, how: How): How | null {
  const message = messageOf(error);
  const notFound = /\b40[45]\b/.test(codesOf(error)) || /HTTP 40[45]|Not Found|Method Not Allowed/.test(message);
  if (!how.sse && transport.kind === "http" && notFound) return { sse: true, legacy: false };
  return !how.legacy && /protocol version/i.test(message) ? { ...how, legacy: true } : null;
}

/**
 * The plugins' servers: connected to (signing in, if they ask, in the browser), kept connected while replies use them and a while
 * after, and their tools for a reply, each asking the user first unless it's allowed.
 */
export class PluginHub {
  private readonly conns = new Map<string, Conn>();
  /** The plugins with more tools than go with every request (listing.ts), as last connected to: not connected to again till they're used. */
  private readonly large = new Set<string>();
  /** Packages' processes, connected or not yet: stopped at once as the app quits. */
  private readonly running = new Set<{ close: () => Promise<void> }>();

  constructor(private readonly store: PluginStore) {}

  private set(id: string, conn: Conn): void {
    this.conns.set(id, conn);
    emit("plugins:changed");
  }

  private liveOf(id: string): Live | undefined {
    const conn = this.conns.get(id);
    return conn?.state === "connected" ? conn.live : undefined;
  }

  /** A curated one with its logo as the list has it now, though it was added before that changed. */
  info({ id, name, title, description, icon, iconDark, kind, where, tools }: SavedPlugin): PluginInfo {
    const look = curatedLook(name) ?? { icon, ...(iconDark !== undefined && { iconDark }) };
    return { id, name, title, description, ...look, kind, where, status: statusOf(this.conns.get(id), tools) };
  }

  /** Check a proposal by its registry name, without connecting or returning any settings or error details. */
  async stateOf(name: string): Promise<PluginStatus["state"] | undefined> {
    const plugin = (await this.store.list()).find((p) => p.name === name);
    return plugin ? this.conns.get(plugin.id)?.state ?? "connecting" : undefined;
  }

  /** Since the app started, or since it was last closed. */
  tried(id: string): boolean {
    return this.conns.has(id);
  }

  /** Null if it can't be, its status saying why. */
  connect(plugin: SavedPlugin): Promise<Live | null> {
    const conn = this.conns.get(plugin.id);
    if (conn?.state === "connected") return Promise.resolve(conn.live);
    if (conn?.state === "connecting") return conn.pending;
    // Being signed in to: that connects it.
    if (conn?.state === "signing-in") return Promise.resolve(null);
    const pending = this.attempt(plugin).then((outcome) => this.settle(plugin, outcome));
    this.set(plugin.id, { state: "connecting", pending });
    return pending;
  }

  async reconnect(plugin: SavedPlugin): Promise<Live | null> {
    await this.close(plugin.id);
    return this.connect(plugin);
  }

  /** Signing in, a server that wants the user to sign in has its page opened in the browser, and the code that comes back exchanged. */
  private async attempt(plugin: SavedPlugin, signIn?: SignIn, how: How = { sse: false, legacy: false }): Promise<Outcome> {
    const built = await this.store.connection(plugin.id).catch(messageOf);
    if (typeof built === "string") return failed(built);
    const oauth = pluginOAuth(plugin.id, this.store, signIn);
    const seen: Seen = { turnedAway: false };
    try {
      const transport = await this.open(built, oauth, how.sse, seen);
      const { createMCPClient } = await import("@ai-sdk/mcp");
      const client = await createMCPClient({
        transport,
        clientName: APP_NAME,
        version: APP_VERSION,
        onUncaughtError: () => {},
        protocolVersionDiscovery: !how.legacy,
        initializationOptions: { timeout: CONNECT_TIMEOUT[plugin.kind] },
      });
      return { state: "ready", client };
    } catch (error) {
      if (oauth.needsSignIn && signIn && seen.finishAuth) {
        const exchanged = await signIn.code().then(seen.finishAuth).then(() => null, (failure: unknown) => failure);
        if (isAbort(exchanged)) throw exchanged;
        return exchanged ? failed(reason(exchanged, built)) : this.attempt(plugin);
      }
      if (oauth.needsSignIn) return { state: "sign-in" };
      if (seen.turnedAway) return this.turnedAway(plugin);
      const next = retry(error, built, how);
      return next ? this.attempt(plugin, signIn, next) : failed(reason(error, built));
    }
  }

  /** Its command run here, or its address reached. */
  private async open(built: Built, oauth: ReturnType<typeof pluginOAuth>, sse: boolean, seen: Seen): Promise<Transport> {
    if (built.transport.kind === "stdio") {
      const { StdioMCPTransport } = await import("@ai-sdk/mcp/mcp-stdio");
      const stdio = new StdioMCPTransport({ ...built.transport, env: { ...(await env()), ...built.env }, stderr: "ignore" });
      const close = stdio.close.bind(stdio);
      stdio.close = () => (this.running.delete(stdio), close());
      this.running.add(stdio);
      return stdio;
    }
    const url = new URL(built.transport.url);
    // Its server's own 401s: it turned the app away (with no sign-in that works, its keys are wanted).
    const watched = async (to: string | URL, init?: RequestInit) => {
      const response = await fetch(to, init);
      if (response.status === 401 && new URL(to).href === url.href) seen.turnedAway = true;
      return response;
    };
    const options = { authProvider: oauth, requestInit: { headers: built.headers }, fetch: watched };
    const [{ SSEClientTransport }, { StreamableHTTPClientTransport }] = await Promise.all([
      import("@modelcontextprotocol/sdk/client/sse.js"),
      import("@modelcontextprotocol/sdk/client/streamableHttp.js"),
    ]);
    const http = sse || built.transport.kind === "sse" ? new SSEClientTransport(url, options) : new StreamableHTTPClientTransport(url, options);
    seen.finishAuth = (code) => http.finishAuth(code);
    return http;
  }

  /** Turned away, with no sign-in that works for Void: the keys it takes, if it says it takes any. */
  private async turnedAway(plugin: SavedPlugin): Promise<Outcome> {
    const inputs = plugin.inputs.filter((input) => input.secret && !input.id.startsWith("env:"));
    if (inputs.length === 0) return failed("Its server turned Void away: its sign-in only takes apps registered with it.");
    const given = await this.store.values(plugin.id);
    return { state: "keys", inputs, ...(inputs.some((input) => given[input.id]) && { error: "Its server didn’t take the key given." }) };
  }

  /** Connected, its tools listed; or how it is, saying why not. */
  private async settle(plugin: SavedPlugin, outcome: Outcome): Promise<Live | null> {
    if (outcome.state !== "ready") {
      this.set(plugin.id, outcome);
      return null;
    }
    const { client } = outcome;
    try {
      const definitions: Definition[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools({ ...(cursor && { params: { cursor } }), options: { timeout: LIST_TIMEOUT } });
        definitions.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor && definitions.length < 1000);
      const live: Live = { client, definitions, tools: client.toolsFromDefinitions({ tools: definitions }), users: 0, calls: 0 };
      if (isLarge(definitions)) this.large.add(plugin.id);
      else this.large.delete(plugin.id);
      await this.close(plugin.id);
      this.set(plugin.id, { state: "connected", live });
      this.release(plugin.id, live, 0);
      return live;
    } catch (error) {
      await client.close().catch(() => {});
      this.set(plugin.id, failed(`It connected, but its tools couldn’t be listed: ${messageOf(error)}`));
      return null;
    }
  }

  private release(id: string, live: Live, uses = 1): void {
    live.users -= uses;
    if (live.users > 0) return;
    clearTimeout(live.idle);
    live.idle = setTimeout(() => {
      if (this.liveOf(id) === live && live.users <= 0) void this.close(id);
    }, CLOSE_UNUSED_AFTER).unref();
  }

  /** A package's process stops with it. */
  private async close(id: string): Promise<void> {
    const live = this.liveOf(id);
    if (!live) return;
    this.conns.delete(id);
    clearTimeout(live.idle);
    await live.client.close().catch(() => {});
  }

  /** As the app quits: sign-ins and packages' processes stopped at once, then the connections closed. */
  async closeAll(): Promise<void> {
    for (const conn of this.conns.values()) if (conn.state === "signing-in") conn.abort.abort();
    for (const transport of this.running) void transport.close().catch(() => {});
    await Promise.all([...this.conns.keys()].map((id) => this.close(id)));
  }

  async forget(id: string): Promise<void> {
    this.cancelSignIn(id);
    await this.close(id);
    this.conns.delete(id);
    this.large.delete(id);
  }

  cancelSignIn(id: string): void {
    const conn = this.conns.get(id);
    if (conn?.state === "signing-in") conn.abort.abort();
  }

  /**
   * Its authorization server's page opens in the browser, which comes back to the app with a code that's exchanged for tokens
   * (kept, and refreshed as they run out). Resolves once it's connected; rejects with an AbortError if it's cancelled.
   */
  async signIn(plugin: SavedPlugin): Promise<void> {
    this.cancelSignIn(plugin.id);
    const abort = new AbortController();
    await this.close(plugin.id);
    this.set(plugin.id, { state: "signing-in", abort });
    let callback: Awaited<ReturnType<typeof listenForCallback>> | undefined;
    try {
      callback = await listenForCallback(abort.signal);
      const outcome = await this.attempt(plugin, callback);
      if (abort.signal.aborted) throw cancelled();
      if (!(await this.settle(plugin, outcome))) throw new Error("Couldn’t sign in.");
    } catch (error) {
      if (isAbort(error)) this.set(plugin.id, { state: "sign-in" });
      else if (this.conns.get(plugin.id)?.state === "signing-in") this.set(plugin.id, failed(messageOf(error)));
      throw error;
    } finally {
      callback?.close();
    }
  }

  /** Direct MCP calls and tools discovered mid-reply have the same approval, cancellation and connection lifetime checks. */
  private bind(plugin: SavedPlugin, live: Live, definition: Definition, { approve, signal }: { approve: Approver; signal: AbortSignal }) {
    const original = live.tools[definition.name];
    if (!original || !Object.hasOwn(live.tools, definition.name)) return;
    const title = `${plugin.title}: ${titleOf(definition)}`;
    const check = () => {
      signal.throwIfAborted();
      if (this.liveOf(plugin.id) !== live) throw new Error(`${plugin.title} disconnected. Check its tools again with use_plugin.`);
    };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- @ai-sdk/mcp types its tools with its own copy of ai's provider-utils
    return {
      ...original,
      title,
      execute: async (input, options) => {
        const now = await this.store.get(plugin.id);
        if (!now) throw new Error(`The ${plugin.title} plugin was taken out.`);
        check();
        const permission = Object.hasOwn(now.tools, definition.name) ? now.tools[definition.name] : defaultPermission(definition);
        if (permission !== "allow") {
          const detail = { action: title, input: JSON.stringify(input, null, 2) };
          const answer = await approve(options.toolCallId, modelName(plugin.id, definition.name), `${title} ${JSON.stringify(input).slice(0, 300)}`, detail);
          if (!answer) throw new Error(SAID_NO.declined);
          check();
          if (answer === "always") await this.setPermission(plugin.id, definition.name, "allow");
        }
        check();
        const late = `${title} timed out after ${CALL_TIMEOUT / 1000} s.`;
        live.calls++;
        try {
          return await timeLimited(CALL_TIMEOUT, late, (abortSignal) => original.execute(input, { ...options, abortSignal }), options.abortSignal);
        } catch (error) {
          // The connection broke (a tool's own failure comes back as its result), or its server's stuck: the next call connects
          // again. Timed out with another call under way, it's left to that one, which may only be slow.
          const inUse = messageOf(error) === late && live.calls > 1;
          if (this.liveOf(plugin.id) === live && !isAbort(error) && !inUse) void this.close(plugin.id).then(() => emit("plugins:changed"));
          throw error;
        } finally {
          live.calls--;
        }
      },
    } as Tool<Record<string, unknown>, unknown>;
  }

  /** The plugin a call names: by its id, its registry name or its title. */
  private async called(name: string): Promise<SavedPlugin> {
    const all = await this.store.list();
    const byTitle = all.filter((p) => p.title.toLowerCase() === name.toLowerCase());
    const exact = all.find((p) => p.id === name || p.name === name);
    if (!exact && byTitle.length > 1) throw new Error(`Specify a plugin id: ${byTitle.map((p) => p.id).join(", ")}.`);
    const plugin = exact ?? byTitle[0];
    if (!plugin) throw new Error(`No installed plugin named ${name}.`);
    return plugin;
  }

  /**
   * Looks up just this plugin at call time, whatever tools the turn began with: its tools (no `tool`), what one takes (no
   * `input`, and it isn't run), or that one run.
   */
  async use(request: { name: string; tool?: string | undefined; input?: Record<string, unknown> | undefined }, options: ToolExecutionOptions<unknown>, approve: Approver, signal: AbortSignal) {
    const { tool, input } = request;
    const plugin = await this.called(request.name);
    signal.throwIfAborted();
    const state = this.conns.get(plugin.id)?.state;
    if (state === "keys" || state === "sign-in" || state === "signing-in") return { id: plugin.id, state };
    const live = await Promise.race([this.connect(plugin), sleep(REPLY_WAITS, null)]);
    signal.throwIfAborted();
    if (!live) return { id: plugin.id, state: this.info(plugin).status.state };
    if (!tool) return { id: plugin.id, ...listing(live.definitions) };
    const definition = live.definitions.find((d) => d.name === tool);
    if (definition && !input) return { id: plugin.id, tool: toldOf(definition), note: "Not run yet. To run it, call use_plugin again with its input ({} if it takes none)." };
    const bound = definition && this.bind(plugin, live, definition, { approve, signal });
    if (!bound?.execute) throw new Error(`No such tool on ${plugin.title}. Call use_plugin with just its name for current tools.`);
    live.users++;
    clearTimeout(live.idle);
    try {
      return await bound.execute(input ?? {}, options);
    } finally {
      this.release(plugin.id, live);
    }
  }

  /**
   * Each named for its plugin, asking first (`approve`) unless allowed; `release` them once the reply's done. And `lookups`, the
   * plugins to look up instead (use), as it takes them: those with more tools than go with every request, and one still connecting.
   */
  async forReply(approve: Approver, signal: AbortSignal): Promise<{ tools: ToolSet; lookups: string[]; release: () => void }> {
    const all = await this.store.list();
    // Not one waiting on the user (to sign in, or for keys), nor, a while, one that failed: they'd hold every reply up.
    const plugins = all.filter((plugin) => {
      const conn = this.conns.get(plugin.id);
      return !conn || conn.state === "connected" || conn.state === "connecting" || (conn.state === "failed" && Date.now() - conn.at > RETRY_FAILED_AFTER);
    });
    const used: [string, Live][] = [];
    // Each plugin's tools in its place among the plugins, by name, not in the order they connected: the same tools go in the
    // same order each reply, so a model's cache of its requests' start (which its tools begin) is read back.
    const each = new Map<number, ToolSet>();
    await Promise.all(
      plugins.map(async (plugin, i) => {
        if (this.large.has(plugin.id)) return;
        const live = await Promise.race([this.connect(plugin), sleep(REPLY_WAITS, null)]).catch(() => null);
        if (!live || signal.aborted || this.large.has(plugin.id)) return;
        live.users++;
        clearTimeout(live.idle);
        used.push([plugin.id, live]);
        const own: ToolSet = {};
        each.set(i, own);
        for (const definition of [...live.definitions].sort((a, b) => Number(a.name > b.name) - Number(a.name < b.name))) {
          const bound = this.bind(plugin, live, definition, { approve, signal });
          if (bound) own[modelName(plugin.id, definition.name)] = bound;
        }
      }),
    );
    const tools: ToolSet = {};
    for (let i = 0; i < plugins.length; i++) Object.assign(tools, each.get(i));
    const named = ({ id, title }: SavedPlugin) => (all.some((p) => p.id !== id && p.title.toLowerCase() === title.toLowerCase()) ? id : title);
    const lookups = plugins.filter(({ id }) => this.large.has(id) || this.conns.get(id)?.state === "connecting").map(named);
    return { tools, lookups, release: () => used.forEach(([id, live]) => this.release(id, live)) };
  }

  async setPermission(id: string, tool: string, permission: ToolPermission): Promise<void> {
    await this.store.setTool(id, tool, permission);
    emit("plugins:changed");
  }
}
