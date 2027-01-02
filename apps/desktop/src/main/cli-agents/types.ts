import path from "node:path";
import { isDeepStrictEqual, stripVTControlCharacters } from "node:util";
import { z } from "zod";
import { notInstalled, SIGN_IN_STOPPED } from "../../shared/settingsWords";
import type { SignInWay } from "../../shared/types";
import { signal as kill, spawnChild } from "../children";

/**
 * Coding agents run as the user's own programs, signed in as the user is in them (Claude Code, Codex, ACP agents). A reply
 * from one is one of its turns in the chat's worktree, with the app's system prompt and its tools over MCP (bridge.ts).
 */

/**
 * `server`: an MCP tool's server; null for a tool of the agent's own. A compaction, the agent's of its own conversation:
 * started, made (`summary`, where it says it) or dropped (it stopped without making one). `has`: a message is in its conversation
 * for good, a stop or not: the one steered in as `id` (Placement), else its turn's prompt. Only an agent that can tell says so.
 */
export type AgentEvent =
  | { type: "session"; id: string }
  | { type: "has"; id?: string }
  | { type: "text"; delta: string }
  | { type: "text-end"; discard?: true }
  | { type: "tool-start"; id: string; name: string; server: string | null; input: unknown }
  | ({ type: "tool-end"; id: string } & Outcome)
  | { type: "compaction"; state: "started" | "made" | "dropped"; summary?: string };

/** How a tool call ended: what it gave back, in words, or a web search's links to what it found, as an API key's model's has them. */
export type Outcome = { output: string | SearchLink[]; error: boolean };
export type SearchLink = { title: string; url: string };

/** A tool call as it starts: its tool, the tool's server, and its input. */
export type Call = Omit<Extract<AgentEvent, { type: "tool-start" }>, "type" | "id">;

/** A turn's tool calls, each reported started once, then ended once. */
export class Calls<C extends Call = Call> {
  private readonly started = new Map<string, C>();
  private readonly ended = new Set<string>();

  constructor(private readonly emit: (event: AgentEvent) => void) {}

  /** Reports a call's start, once: what it is, as it was first said. */
  start(id: string, call: C): C {
    const known = this.started.get(id);
    if (known) return known;
    this.started.set(id, call);
    this.emit({ type: "tool-start", id, ...call });
    return call;
  }

  /** Says a call under way again, if more of it's known now: a web search's words, which come as it ends; what one said as it was being written is given. */
  known(id: string, call: C): void {
    if (this.ended.has(id) || isDeepStrictEqual(this.started.get(id), call)) return;
    this.started.set(id, call);
    this.emit({ type: "tool-start", id, ...call });
  }

  end(id: string, outcome: Outcome): void {
    if (!this.started.has(id) || this.ended.has(id)) return;
    this.ended.add(id);
    this.emit({ type: "tool-end", id, ...outcome });
  }

  /** Ends the calls still under way as the turn ends, with `output` ("Done.", or why not, an error). */
  endAll(output: string): void {
    for (const id of this.started.keys()) if (!this.ended.has(id)) this.emit({ type: "tool-end", id, output, error: output !== "Done." });
    this.started.clear();
  }
}

/** An agent told to end what it's doing, for what the user sends now (CutIn), has this long to hear that before the app's calls it's waiting on, ended by then, answer it. */
export const CUT_HEARD_MS = 50;
/** And this long to end it, before its turn's stopped for that instead. */
export const CUT_MS = 5000;

/** The app's tools: an MCP server over streamable HTTP on localhost, which takes `token` as a bearer token. */
export interface McpServer {
  name: string;
  url: string;
  token: string;
}

/** Ordinary prompts stay strings. Image attachments travel inline, interleaved with the user's text. */
export type PromptPart = { type: "text"; text: string } | { type: "image"; mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; data: string };
export type AgentPrompt = string | PromptPart[];
export const promptParts = (prompt: AgentPrompt): PromptPart[] => typeof prompt === "string" ? [{ type: "text", text: prompt }] : prompt;

/** A queued input has been accepted for delivery. The agent calls place at its position in the stream. */
export type Placement = { id: string; place: () => void };
export type TakeInput = (prompt: AgentPrompt, placement: Placement) => Promise<boolean | "queued">;
/**
 * Cuts what the turn's doing, and has the agent answer `prompt` next, in the same turn (Send now). The app's
 * calls under way have ended by then, which `prompt` tells of. It says when they can answer the agent, if that's before it's on to
 * the prompt (`heard`: once it's been told, so its record says why they ended), and when the agent's on to the prompt
 * (`placed`): what it says from then on comes after it; and, if it can tell, that the prompt's in its conversation for good (`had`, as
 * AgentEvent's `has`). False, it couldn't: its turn's stopped for it instead.
 */
export type SentNow = { placed: () => void; had: () => void };
export type CutIn = (prompt: AgentPrompt, say: SentNow & { heard: () => void }) => Promise<boolean>;

export interface AgentTurn {
  cwd: string;
  /** Whether it may be told to trust `cwd`, if it won't start in a folder it doesn't (AcpSpec.trust): a project's, as the user has it (projectTrust.ts); one of the app's own, empty, always. */
  trusts: boolean;
  /** The agent's own ID for the model; "" for its default. */
  model: string;
  effort: string | null;
  /** The model's `fast` (`AgentModel`), with its fast mode on; null runs it at its usual speed. */
  fast: string | null;
  /** The model's efforts as the turn found them, where the agent says them only for the model a session's on (an ACP agent's). */
  learned?: (levels: Levels) => void;
  /** A "session" event's ID to go on with; null starts a conversation. */
  session: string | null;
  prompt: AgentPrompt;
  system: string;
  /** None for a turn that only answers (a quick question). */
  mcp: McpServer | null;
  /** Only the app's tools, not the agent's own web search: a PR bot's review, which reads a pull request and nothing else. */
  shut?: boolean;
  /** Not kept in the agent's history (a subagent's). */
  ephemeral: boolean;
  /** Asks the user before a call of the agent's own tools that changes their machine. */
  approve: (ask: { id: string | null; tool: string; summary: string }) => Promise<boolean>;
  emit: (event: AgentEvent) => void;
  signal: AbortSignal;
  env: Record<string, string>;
  /**
   * Register how to send input mid-turn: `take`, as the turn goes, nothing stopped for it, and `cutIn`. Codex takes it at once; Claude
   * Code with the next tool result ("tool"); an ACP agent that can as a call of its runs ("call"), read as that ends: before one, it'd
   * be read no sooner, and be in the chat in the middle of what it's writing. What it can't take (`take` null, as with Cursor, or a
   * false return) is a follow-up turn's.
   */
  steerable?: (take: TakeInput | null, when?: "immediate" | "tool" | "call", cutIn?: CutIn) => void;
  /** A call of the agent's own tools is ending, its result not with the agent yet: what waits for it goes in then, as at the end of one of the app's. */
  ending?: () => Promise<void>;
}

/**
 * A model, and how hard it can be told to think (the agent's own names, least first; its default, where it says one); `fast`,
 * the agent's own word for its fast mode, where it has one: Codex's service tier ("priority"), Claude Code's "fast".
 */
export const AgentModel = z.object({ id: z.string(), label: z.string(), efforts: z.array(z.string()).optional(), defaultEffort: z.string().optional(), fast: z.string().optional() });
export type AgentModel = z.infer<typeof AgentModel>;
export type Levels = Pick<AgentModel, "efforts" | "defaultEffort">;

/**
 * Its program, and how it's signed in ("Claude Max"), as whom (`account`, an email), where it says; `home`, the folder its login's
 * in, for an account added beside the user's own one on this computer; `bySettings`, signed in by its own settings, with no
 * login of its own (claude-settings.ts); `args`, those an older build kept for it (cli-agents.json), before its own.
 */
export const Found = z.object({ path: z.string(), how: z.string(), account: z.string().optional(), home: z.string().optional(), bySettings: z.boolean().optional(), args: z.array(z.string()).optional() });
export type Found = z.infer<typeof Found>;

/** Why an agent isn't here, as far as it's sure: it says it's signed out, or its program isn't on this computer. */
export const Gone = z.enum(["signed-out", "missing"]);
export type Gone = z.infer<typeof Gone>;

/** An agent here, signed in, and its models, its default first: null, it couldn't list them this time (those known stand). */
export type Look = { found: Found; models: AgentModel[] | null };

/** How much of an account's plan is used, and when it was read (ms). */
export const Usage = z.object({ at: z.number(), limits: z.array(z.object({ name: z.string(), used: z.number(), resetsAt: z.number().nullable() })) });
export type Usage = z.infer<typeof Usage>;

/** An agent's own sign-in, run by the app as the user would run it (Settings › Providers' Sign in). */
export interface SignIn {
  env: Record<string, string>;
  /** The folder the login's kept in, for another account beside the user's own; none, its usual one. */
  home?: string | undefined;
  signal: AbortSignal;
  /** Says it's gone on in the browser, or in the terminal it's run in (`terminal`). */
  going: (way: SignInWay) => void;
  /** A page, opened in the browser. */
  open: (url: string) => Promise<void>;
  /**
   * `file args`, run in a terminal Settings shows, for the user to sign in in: its exit code. `done` is asked every few seconds
   * while it runs: true ends it (signed in, while what was run is still open, as an agent's own app is).
   */
  terminal: (run: { file: string; args: string[]; env: Record<string, string>; done: () => Promise<boolean> }) => Promise<number>;
}

export interface Agent {
  /** Its provider's ID: "claude-code", "codex", "gemini-cli", … */
  id: string;
  name: string;
  /** Marked Recommended where it's offered (Settings › Providers' list): Claude Code and Codex. */
  recommended?: true;
  /** Its own record can lose a turn that's cut, what it was asked too (Gemini CLI 0.74.1's does, as it writes or thinks): it's told that. */
  forgets?: true;
  /** It can be signed in to several accounts at once, each one's login in a folder of its own (`home`). */
  accounts?: true;
  /** Its own sign-in: resolves once it's done; rejects with an Error whose message is for the user, or an AbortError, stopped. */
  signIn: (signIn: SignIn) => Promise<void>;
  /**
   * Looks for it, signed in (to the login in `home`, or its usual one). Rejects where it can't tell (too slow, offline, it
   * crashed): that's never taken for signed out, which would take the user's provider away from them.
   */
  look: (env: Record<string, string>, home?: string) => Promise<Look | Gone>;
  /** Its models where they've never been listed. */
  fallback: AgentModel[];
  /** How much of its account's plan is used: its limits, those there are. */
  usage?: (found: Found, env: Record<string, string>) => Promise<Usage["limits"]>;
  /** Rejects with an Error whose message is for the user. */
  run: (found: Found, turn: AgentTurn) => Promise<void>;
}

/** Checks' stand-in agents (VOID_AGENT_BIN, with --mock-ai): each agent's program looked for there alone, never the real one. */
const STAND_INS = process.argv.includes("--mock-ai") ? process.env.VOID_AGENT_BIN || null : null;
export const standIns = (programs: string[]): string[] | null => (STAND_INS ? programs.map((program) => path.join(STAND_INS, program)) : null);

export const stopped = () => new DOMException(SIGN_IN_STOPPED, "AbortError");
/** Its program isn't on this computer: there's nothing to sign in with. */
export const notHere = (name: string) => new Error(notInstalled(name));
/** Signed out, found as a reply's run: where to sign in again (its popup links there: shared/settingsWords.ts). */
export { signInAgain } from "../../shared/settingsWords";
/** A sign-in that ended without signing in, and its last words (`said`), if any. */
export const notSignedIn = (name: string, said = "") => new Error(`${name}'s sign-in didn't finish${said ? `: ${said}` : "."}`);

/** The last line a program printed, its colors taken out. */
export const lastLine = (said: string) => stripVTControlCharacters(said).trim().split("\n").at(-1)?.trim() ?? "";

/**
 * A program's own sign-in, run without a terminal, as it opens the browser itself and waits for its page (Claude Code's
 * `claude auth login`): done once it exits 0. Stopped, it's ended.
 */
export function runSignIn(name: string, file: string, args: string[], { env, signal }: Pick<SignIn, "env" | "signal">): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(stopped());
    const child = spawnChild(file, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    const hear = (chunk: Buffer) => void (said = (said + chunk.toString()).slice(-SAID_KEPT));
    child.stdout?.on("data", hear);
    child.stderr?.on("data", hear);
    const stop = () => kill(child.pid, true);
    signal.addEventListener("abort", stop, { once: true });
    child.once("error", (error) => {
      signal.removeEventListener("abort", stop);
      reject("code" in error && error.code === "ENOENT" ? notHere(name) : error);
    });
    child.once("close", (status) => {
      signal.removeEventListener("abort", stop);
      if (signal.aborted) reject(stopped());
      else if (status === 0) resolve();
      else reject(notSignedIn(name, lastLine(said)));
    });
  });
}

const SAID_KEPT = 4000;

/** The user's environment less the variables starting with any of `drop`: those that would sign the agent in another way. */
export function agentEnv(env: Record<string, string>, drop: string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !drop.some((prefix) => name.startsWith(prefix))));
}

/** A conversation its agent can't go on with, whatever's said in it next, or no longer has: the chat starts another, told what's been said (reply.ts). */
export class StuckConversation extends Error {}

export function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/** `message`, said to be `name`'s unless it says so already (or is ours: "Couldn't start …"). */
export const saidBy = (name: string, message: string) => (message.startsWith(name) || message.startsWith("Couldn't") ? message : `${name}: ${message}`);
