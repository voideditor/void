import type { anthropic } from "@ai-sdk/anthropic";
import type { Tool, ToolSet } from "ai";
import { readlink, realpath } from "node:fs/promises";
import path from "node:path";
import type { Label } from "../../shared/labels";
import { SAID_NO } from "../../shared/saidNo";
import type { EnvRequest, KeyScope, MemoryScope, MessagePermission, OutsideUse, PluginRequest, QuestionRequest, RequestAnswer, Review, TextRequest } from "../../shared/types";
import type { ProviderModel } from "../providers";

/** What the system prompt says that's the chat's. */
export interface PromptContext {
  /** The chat's worktree; null: the chat has no folder. */
  cwd: string | null;
  worktreeLabel: string;
  instructions: string | null;
  review: ReviewAccess | null;
  /** Its team, signed in to one (its shared tasks the agent's to read), and a task's own chat's Check for overlap. */
  team: TeamPrompt | null;
  /** The project memory index for this reply. Keep the account and team fixed if the user switches while a tool waits. */
  memories?: MemoryPrompt | null;
  /** Its project's skills (agent/skills.ts): its folder, and the list of them the system prompt has. */
  skills?: SkillsPrompt | null;
  /**
   * A task's Main agent's: its project's review bots, each with the branch the user would have it run before work's merged
   * into (reviewAsks.ts botsOf). Only told: nothing runs them but the Main agent (run_reviewers).
   */
  bots?: { name: string; branch: string | null }[] | null;
  /** The group the user put its task in (agent/groups.ts), its agents' theirs: the system prompt says which. None, null. */
  group?: Label | null;
}

/** A project's skills for a reply: the project (read_skill reads them from its team's server, or this Mac) and their list. */
export interface SkillsPrompt {
  scope: MemoryScope;
  index: string;
}

/** Its memories' index; whose they are, the team's (`teamId`, signed in to `accountId`) or this Mac's (both null). */
export interface MemoryPrompt {
  accountId: string | null;
  teamId: string | null;
  writable: boolean;
  index: string;
}

/** What the system prompt says of the user's team (`inTeam`: signed in to one) and, in a task's own chat, always, the check that no teammate is on it (`scan`, internalPrompts.ts). */
export interface TeamPrompt {
  inTeam: boolean;
  scan: string | null;
}

/** Roles constrain tools, not the shared system prompt. */
export interface Capabilities {
  lead: TaskLead | null;
  branch: boolean;
  background: { readOnly: boolean } | null;
}

/** What every tool knows of the chat it's working for. */
export interface ToolContext extends PromptContext, Capabilities {
  threadId: string;
  /** Private copies requested by this reply for use in commands. Removed when the reply ends. */
  attachmentDir?: Promise<string>;
  /** A hidden chat waits for permission in the visible chat that started it. */
  requestTarget: { threadId: string; reviewer?: string };
  model: ProviderModel;
  signal: AbortSignal;
  /** Asks the user before something that changes their machine, or reaches outside the worktree (`outside`); false if they decline. */
  approve: (toolCallId: string, tool: string, summary: string, outside?: OutsideUse) => Promise<boolean>;
  /** A message, questions, a plugin proposal, a reply in their own words or a secret, waited for even with Full access. */
  ask: (toolCallId: string, request: QuestionRequest | TextRequest | MessagePermission | PluginRequest | EnvRequest) => Promise<RequestAnswer>;
  env: EnvAccess | null;
  native: NativeTools;
  plugins: ToolSet;
  /** Tells the user (in a notification, while they're in another app) that the chat waits on them for `what`. */
  notify: (what: string) => void;
  /** Whether the user's sent the chat messages its reply hasn't taken in yet (steers waiting): written without seeing what it's said since. */
  unread?: () => Promise<boolean>;
  /** The models a chat can be on, every one the user has (start_agent's and start_background_agent's model). */
  chatModels: ModelChoice[];
}

/** A model a chat can be put on: its id and its name. */
export type ModelChoice = { id: string; label: string };

/** The task a main agent leads: its worktree, in its project's repository, and the model its branches' chats get. */
export interface TaskLead {
  repo: string;
  task: string;
  projectId: string;
  model: string;
  /** The team the task was made in, which its branches' chats are in too. */
  teamId?: string;
}

/** A PR reviewer's review of a `commit` (prReviews.ts): it tests in a worktree of its own, checked out at it (`cwd`), and records its verdict. */
export interface ReviewAccess {
  cwd: string;
  instructions: string;
  commit: { sha: string; subject: string };
  record: (verdict: Review) => Promise<void>;
}

/** Tools a provider defines, which its models are trained on. */
export interface NativeTools {
  textEditor: typeof anthropic.tools.textEditor_20250728 | null;
  webSearch: Tool | null;
}

/** A project's environment variables, which the user gave its agents. */
export interface EnvAccess {
  values: () => Promise<Record<string, string>>;
  /** A separate save callback per prompt binds the destination and revision to that specific tool call. */
  request: (name: string, suggested: KeyScope, replace: boolean) => Promise<{
    options: Pick<EnvRequest, "scope" | "team">;
    save: (value: string, scope: KeyScope) => Promise<void>;
  } | null>;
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

/**
 * Where `file` is, as it is on disk: its absolute path, every link in it followed, and whether that's outside the worktree
 * (a link in the worktree to a file outside it is). It's that path a use asks the user of and works on, so a link can't send
 * a write anywhere its card didn't say. Outside the worktree, each use asks first, a read too, as a command would
 * (approveOutside); it's never just refused.
 */
export async function located(ctx: WorktreeContext, file: string): Promise<{ full: string; outside: boolean }> {
  const [full, root] = await Promise.all([onDisk(path.resolve(ctx.cwd, file)), realpath(ctx.cwd).catch(() => ctx.cwd)]);
  const relative = path.relative(root, full);
  return { full, outside: relative.startsWith("..") || path.isAbsolute(relative) };
}

/**
 * `full` with each link in it followed, as far as there's anything there, then the rest as given: a link to what isn't there
 * yet too (where a write through it would make it). Only a name that isn't there, or is there but isn't a link, is kept as
 * given. Any other failure to read one (links in a loop, or more than the system follows, a path too long, no access) is an
 * error, never a name kept unread, which its use would follow; so are more than 40 links. What's kept under a link is looked
 * at again under where it leads: its target's text ("x/..") needn't be what the system would follow, so a name it didn't
 * find under the link says nothing of what's under the target.
 */
async function onDisk(full: string): Promise<string> {
  const rest: string[] = [];
  let at = full;
  for (let links = 0; ; ) {
    const real = await realpath(at).catch(() => null);
    if (real !== null) return path.join(real, ...rest);
    const to = await readlink(at).catch((err: unknown) => {
      if (err instanceof Error && "code" in err && (err.code === "ENOENT" || err.code === "EINVAL")) return null;
      throw err;
    });
    const up = path.dirname(at);
    // A root that won't resolve (a drive or share that isn't there): the path as it's come to be.
    if (to === null && up === at) return path.join(at, ...rest);
    if (to === null) {
      rest.unshift(path.basename(at));
      at = up;
    } else {
      if (++links > 40) throw new Error(`Too many links in ${full}.`);
      at = path.join(path.resolve(await realpath(up), to), ...rest.splice(0));
    }
  }
}

/** `file` as it is on disk, if that's in `folder` as it is (a link in it to elsewhere isn't); else null. */
export async function realIn(folder: string, file: string): Promise<string | null> {
  const [real, of] = await Promise.all([realpath(file).catch(() => null), realpath(folder).catch(() => null)]);
  const relative = real && of ? path.relative(of, real) : "..";
  return relative.startsWith("..") || path.isAbsolute(relative) ? null : real;
}

/** Bidirectional controls: on screen they turn the words after them around ("a\u{202E}txt.plist" reads "atsilp.txt"). */
const BIDI = /[\u{61C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;

/**
 * Throws (so the model sees why) unless the user allows this use of a file outside the worktree. Its card says so, the path
 * cut short, whole on hover (renderer/Asks.tsx); its notification, whole. `detail` follows there: "(3 lines)". Its path's
 * bidirectional controls are shown as what they are (\u{202E}), never acted on, so it reads as the file it is.
 */
export async function approveOutside(ctx: ToolContext, toolCallId: string, tool: string, { detail, ...use }: OutsideUse & { detail?: string }): Promise<void> {
  const shown = { ...use, path: use.path.replace(BIDI, (c) => `\\u{${c.charCodeAt(0).toString(16).toUpperCase()}}`) };
  const summary = `${shown.verb} ${shown.path}, outside this worktree${detail ? ` ${detail}` : ""}`;
  if (!(await ctx.approve(toolCallId, tool, summary, shown))) throw new Error(SAID_NO.declined);
}
