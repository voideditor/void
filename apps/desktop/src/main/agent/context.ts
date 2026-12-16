import type { anthropic } from "@ai-sdk/anthropic";
import type { Tool, ToolSet } from "ai";
import path from "node:path";
import { SAID_NO } from "../../shared/saidNo";
import type { Item } from "../../shared/specState";
import type { Effort, Question, RequestAnswer, Review } from "../../shared/types";
import type { ProviderModel } from "../providers";

/** What the system prompt says that's the chat's. */
export interface PromptContext {
  /** The chat's worktree; null: the chat has no folder. */
  cwd: string | null;
  worktreeLabel: string;
  instructions: string | null;
  /** Spec mode: the user reads only what the tools show under each item. */
  spec: boolean;
  /** Chat mode's spec: a Markdown file the user writes in their own editor. */
  specFile: string | null;
  lead: TaskLead | null;
  /** One of a task's agents, on a branch of its own: its Swarm Manager reads its last reply. */
  branch: boolean;
  review: ReviewAccess | null;
  /** Signed in to a team: its shared tasks are the agent's to read. */
  team: TeamPrompt | null;
}

/** What the system prompt says of the user's team: in a task's own chat, the check that no teammate is on it (Settings › Skills). */
export interface TeamPrompt {
  scan: string | null;
}

/** What every tool knows of the chat it's working for. */
export interface ToolContext extends PromptContext {
  threadId: string;
  model: ProviderModel;
  signal: AbortSignal;
  /** Asks the user before something that changes their machine; false if they decline. */
  approve: (toolCallId: string, tool: string, summary: string) => Promise<boolean>;
  /** Questions or a secret, waited for; null if the user skips it or the reply stops. */
  ask: (toolCallId: string, request: { kind: "questions"; questions: Question[] } | { kind: "env"; name: string; reason: string }) => Promise<RequestAnswer>;
  env: EnvAccess | null;
  native: NativeTools;
  plugins: ToolSet;
  /** Tells the user (in a notification, while they're in another app) that the chat waits on them for `what`. */
  notify: (what: string) => void;
  specItems: () => Promise<Item[]>;
  /** The models a background agent can be given (start_background_agent's model): the chat's own kind's. */
  models: ModelChoice[];
  /** The models a chat can be on, every one the user has (start_agent's model). */
  chatModels: ModelChoice[];
  /** A background agent's model: by its id (null, the chat's own) and how hard it thinks (null, as Settings has it). */
  modelOf: (id: string | null, effort: Effort | null) => Promise<SubagentModel>;
}

/** A model a background agent can be given: its id, its name, and the efforts it takes. */
export type ModelChoice = { id: string; label: string; efforts: Effort[] };

/** A background agent's model, as its loop takes it: an API key's, to call; or its coding agent's (its model and effort), to run. */
export type SubagentModel = { kind: "api"; model: ProviderModel } | { kind: "agent"; model: string; effort: string | null };

/** The task a swarm manager leads: its worktree, in its project's repository, and the model its branches' chats get. */
export interface TaskLead {
  repo: string;
  task: string;
  projectId: string;
  model: string;
  /** The team the task was made in, which its branches' chats are in too. */
  teamId?: string;
}

/**
 * A task's reviewer's reply: it reads the task's worktree (`cwd`), and records its verdict. A PR reviewer's review of a
 * `commit` (prReviews.ts) reads a worktree of its own, off that commit, and has no spec.
 */
export interface ReviewAccess {
  cwd: string;
  instructions: string;
  spec: string;
  commit?: { sha: string; subject: string };
  record: (verdict: Review) => Promise<void>;
}

/** Tools a provider defines, which its models are trained on. */
export interface NativeTools {
  textEditor: typeof anthropic.tools.textEditor_20250728 | null;
  webSearch: Tool | null;
}

/** A project's environment variables, which the user gave its agents. */
export interface EnvAccess {
  names: () => Promise<string[]>;
  values: () => Promise<Record<string, string>>;
  set: (name: string, value: string) => Promise<void>;
}

/** The AI SDK's `tool()`, which ties a schema's type to `execute`: that package is ESM-only, so CommonJS can't require it. */
export function tool<INPUT, OUTPUT>(definition: Tool<INPUT, OUTPUT>): Tool<INPUT, OUTPUT> {
  return definition;
}

export type WorktreeContext = ToolContext & { cwd: string };

/** Throws (so the model sees why) unless the user allows it. */
export async function approve(ctx: ToolContext, toolCallId: string, tool: string, summary: string): Promise<void> {
  if (!(await ctx.approve(toolCallId, tool, summary))) throw new Error(SAID_NO.declined);
}

/** The absolute path of `file`, which must be inside the worktree. */
export function inside(ctx: WorktreeContext, file: string): string {
  const full = path.resolve(ctx.cwd, file);
  const relative = path.relative(ctx.cwd, full);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`${file} is outside this worktree (${ctx.cwd}).`);
  return full;
}
