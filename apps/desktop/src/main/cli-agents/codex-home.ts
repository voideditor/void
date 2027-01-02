import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { agentIdentity } from "../identity";
import { appServer, TOKEN_VAR } from "./codex-tools";
import { RpcProcess, within, type Json } from "./rpc";
import { agentEnv, signInAgain, type AgentTurn, type Found } from "./types";

/**
 * Codex keeps both its thread database and its session files under CODEX_HOME. Give new Void chats
 * their own home. Unprefixed IDs belong to the user's original home and must resume there.
 * Sign-in, model discovery and quick ephemeral answers still use the user's Codex directly.
 */
const PREFIX = "void:";
const DROP = ["OPENAI_API_KEY", "OPENAI_BASE_URL", "CODEX_", "CLAUDE", "ANTHROPIC_"];
const LOGIN_MS = 8_000;
const SIGNED_OUT = signInAgain("Codex");
const UNAVAILABLE = "Couldn't use the current Codex login for a private Void chat.";
const Status = z.object({ authMethod: z.string().nullable(), authToken: z.string().min(1).nullable() });
const Sessions = z.object({ sessions: z.array(z.object({ isActive: z.boolean(), selectedWorkspaceAccountId: z.string().nullable() })) });
const Refresh = z.object({ reason: z.literal("unauthorized"), previousAccountId: z.string().nullish() });
const Config = z.object({ config: z.object({ cli_auth_credentials_store: z.literal("ephemeral"), sqlite_home: z.string().nullish() }) });
const Login = z.object({ type: z.enum(["chatgptAuthTokens", "apiKey"]) });
type Access = { type: "chatgptAuthTokens"; accessToken: string; chatgptAccountId: string } | { type: "apiKey"; apiKey: string };
const fingerprint = (accessToken: string) => createHash("sha256").update(accessToken).digest("hex");

/** The user's environment for their own Codex, or (`home`) for another account's, in a folder of its own. */
export function codexEnv(env: Record<string, string>, home?: string): Record<string, string> {
  const own = home ?? env.CODEX_HOME;
  return { ...agentEnv(env, DROP), ...(own && { CODEX_HOME: own }) };
}

export async function initialize(codex: RpcProcess): Promise<void> {
  await codex.request({ method: "initialize", params: { clientInfo: agentIdentity(), capabilities: { experimentalApi: true, requestAttestation: false } }, schema: z.unknown() });
  codex.notify({ method: "initialized", params: {} });
}

/** The original Codex handles its own keychain, account selection and refresh token. Only the
 * current access credential crosses the two local stdio pipes. Never put it in a file, argv or env. */
async function access(source: RpcProcess, rejected: string | null): Promise<Access | null> {
  await initialize(source);
  const status = (refreshToken: boolean) => source.request({ method: "getAuthStatus", params: { includeToken: true, refreshToken }, schema: Status });
  const current = await status(false);
  // Another turn or the desktop app may have refreshed the login in the meantime.
  const renew = rejected && current.authMethod === "chatgpt" && current.authToken && fingerprint(current.authToken) === rejected;
  const { authMethod, authToken } = renew ? await status(true) : current;
  if (!authToken) return null;
  if (authMethod === "apikey") return { type: "apiKey", apiKey: authToken };
  if (authMethod !== "chatgpt") throw new Error(UNAVAILABLE);
  const { sessions } = await source.request({ method: "accountSession/list", params: { refreshWorkspaceMetadata: false }, schema: Sessions });
  const chatgptAccountId = sessions.find((s) => s.isActive)?.selectedWorkspaceAccountId;
  if (!chatgptAccountId) throw new Error(UNAVAILABLE);
  return { type: "chatgptAuthTokens", accessToken: authToken, chatgptAccountId };
}

export class CodexHome {
  readonly codex: RpcProcess;
  readonly session: string | null;
  readonly separate: boolean;
  private readonly source: RpcProcess["start"];
  private readonly signal: AbortSignal;
  private accountId: string | null = null;
  private lastToken: string | null = null;

  constructor(found: Found, turn: AgentTurn) {
    this.signal = turn.signal;
    this.separate = !turn.ephemeral && (!turn.session || turn.session.startsWith(PREFIX));
    this.session = this.separate && turn.session ? turn.session.slice(PREFIX.length) : turn.session;
    const original = codexEnv(turn.env, found.home);
    this.source = { name: "Codex", file: found.path, args: appServer(false), cwd: os.homedir(), env: original };
    const env = { ...original };
    if (turn.mcp) env[TOKEN_VAR] = turn.mcp.token;
    if (this.separate) {
      const home = path.resolve(original.CODEX_HOME || path.join(os.homedir(), ".codex"), "void");
      fs.mkdirSync(home, { recursive: true, mode: 0o700 });
      if (!fs.lstatSync(home).isDirectory()) throw new Error("Void's Codex home must be a directory.");
      env.CODEX_HOME = home;
      env.CODEX_SQLITE_HOME = home;
    }
    const args = [...appServer(!!turn.mcp), ...(this.separate ? ["-c", 'cli_auth_credentials_store="ephemeral"'] : [])];
    this.codex = new RpcProcess({ ...this.source, args, cwd: turn.cwd, env });
  }

  sessionId(id: string): string {
    return this.separate ? PREFIX + id : id;
  }

  /** A fresh lookup per turn and on refresh, so sign-out and workspace switches take effect.
   * Don't surface an RPC error that could include part of the credential. */
  private async currentLogin(): Promise<Access> {
    this.signal.throwIfAborted();
    const source = new RpcProcess(this.source);
    const stop = () => void source.stop();
    this.signal.addEventListener("abort", stop, { once: true });
    try {
      const login = await within(access(source, this.lastToken), LOGIN_MS).catch(() => { throw new Error(UNAVAILABLE); });
      if (!login) throw new Error(SIGNED_OUT);
      return login;
    } finally {
      this.signal.removeEventListener("abort", stop);
      await source.stop();
    }
  }

  async connect(): Promise<void> {
    const { codex } = this;
    await initialize(codex);
    if (!this.separate) return;
    // Fail closed if managed settings would persist credentials or share the desktop's database.
    const configRead = codex.request({ method: "config/read", params: {}, schema: Config });
    const { config } = await within(configRead, LOGIN_MS).catch(() => { throw new Error("Couldn't verify that Codex will keep the login in memory."); });
    if (config.sqlite_home && config.sqlite_home !== codex.start.env.CODEX_HOME) throw new Error("Codex requires a shared database for this profile.");
    const login = await this.currentLogin();
    this.signal.throwIfAborted();
    if (login.type === "chatgptAuthTokens") {
      this.accountId = login.chatgptAccountId;
      this.lastToken = fingerprint(login.accessToken);
    }
    const reply = await within(codex.request({ method: "account/login/start", params: login, schema: Login }), LOGIN_MS).catch(() => { throw new Error(UNAVAILABLE); });
    if (reply.type !== login.type) throw new Error(UNAVAILABLE);
  }

  async refresh(params: unknown): Promise<Json> {
    const { previousAccountId } = Refresh.parse(params);
    if (!this.accountId || (previousAccountId && previousAccountId !== this.accountId)) throw new Error(SIGNED_OUT);
    const login = await this.currentLogin();
    if (login.type !== "chatgptAuthTokens" || login.chatgptAccountId !== this.accountId) throw new Error(SIGNED_OUT);
    this.lastToken = fingerprint(login.accessToken);
    return { accessToken: login.accessToken, chatgptAccountId: this.accountId, chatgptPlanType: null };
  }
}
