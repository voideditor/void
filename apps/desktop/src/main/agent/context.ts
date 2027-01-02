import type { anthropic } from "@ai-sdk/anthropic";
import type { Tool, ToolSet } from "ai";
import type { Stats } from "node:fs";
import { lstat, readlink, realpath } from "node:fs/promises";
import path from "node:path";
import type { Label } from "../../shared/labels";
import { SAID_NO } from "../../shared/saidNo";

import type { BotLearning, EnvRequest, KeyScope, MemoryScope, MessagePermission, OutsideUse, PluginRequest, ProjectSkill, Proposal, QuestionRequest, RequestAnswer, Review, ReviewedPr, Trigger } from "../../shared/types";
import type { HarnessTurnPlan } from "../harnesses";

import type { ProviderModel } from "../providers";

/** What the system prompt says that's the chat's. */
export interface PromptContext {
  /** The chat's worktree; null: the chat has no folder. */
  cwd: string | null;
  worktreeLabel: string;
  /** Its project's name, as the sidebar has it: what "this project" means in its tools. None, null. */
  project?: string | null;
  instructions: string | null;
  review: ReviewAccess | null;
  /** Its team, signed in to one (its shared tasks the agent's to read), and a task's own chat's Check for overlap. */
  team: TeamPrompt | null;
  /** The project memory index for this reply. Keep the account and team fixed if the user switches while a tool waits. */
  memories?: MemoryPrompt | null;
  /** Its project's skills (agent/skills.ts): its folder, and the list of them the system prompt has. */
  skills?: SkillsPrompt | null;
  /** Its project's PR bots, by name: told of, as they comment on its pull requests by themselves. */
  bots?: string[] | null;
  /** What sends it messages (docs/design.md, Triggers), so it knows what a message from one is. */
  triggers?: Trigger[] | null;
  /** The group the user put its task in (agent/groups.ts), its agents' theirs: the system prompt says which. None, null. */
  group?: Label | null;
  /** The user's plugins whose tools it looks up as it needs them (plugins/hub.ts forReply), by the name use_plugin takes. */
  lookups?: string[];
  /** Active coding harness plan (main/harnesses). Undefined behaves as "default". */
  harness?: HarnessTurnPlan | undefined;
}

/** A project's skills for a reply: the project (read_skill reads them from its team's server, or this Mac), their index for its prompt, and each whole, for a message that calls one (withSkill). */
export interface SkillsPrompt {
  scope: MemoryScope;
  index: string;
  list: ProjectSkill[];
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
  /** It's its session's own chat (Main), in a repository or not: told of its project's PR bots, whose settings it can propose changing (agent/prBots.ts). */
  main: boolean;
  lead: TaskLead | null;
  background: { readOnly: boolean } | null;
}

/** What every tool knows of the chat it's working for. */
export interface ToolContext extends PromptContext, Capabilities {
  threadId: string;
  /** Private copies requested by this reply for use in commands. Removed when the reply ends. */
  attachmentDir?: Promise<string>;
  /** A hidden chat waits for permission in the visible chat that started it. */
  requestTarget: { threadId: string };
  model: ProviderModel;
  signal: AbortSignal;
  /** What a call ends with if it's stopped now, by its ID, where that isn't only that it was (a message on its way: messageChat.ts). */
  ends?: Map<string, () => unknown>;
  /** Those cut off and what each ended with, as it did (index.ts stoppable), for an agent that goes on without their answers (cli-agents/reply.ts). */
  cutOff?: { input: unknown; output: unknown }[];
  /** Asks the user before something that changes their machine, or reaches outside the worktree (`outside`); false if they decline. */
  approve: (toolCallId: string, tool: string, summary: string, outside?: OutsideUse) => Promise<boolean>;
  /** A message, questions, a proposal (a plugin, or what's outside its own session: reach.ts), a reply in their own words or a secret, waited for even with Full access. */
  ask: (toolCallId: string, request: QuestionRequest | MessagePermission | PluginRequest | Proposal | EnvRequest) => Promise<RequestAnswer>;
  env: EnvAccess | null;
  native: NativeTools;
  plugins: ToolSet;
  /** Tells the user (in a notification, while they're in another app) that the chat waits on them for `what`. */
  notify: (what: string) => void;
  /** Whether the user's sent the chat messages its reply hasn't taken in yet (steers waiting): written without seeing what it's said since. */
  unread?: () => Promise<boolean>;
  /** The models a chat can be on, every one the user has (start_session's and start_background_agent's model). */
  chatModels: ModelChoice[];
}

/** A model a chat can be put on: its id and its name. */
export type ModelChoice = { id: string; label: string };

/**
 * The agents a chat leads (lead.ts: a session's own chat or an agent alike), where it works (`task`), in its project's
 * repository, and the model the agents it starts get; each works on a branch of its own off `task`, under it (`parentId`).
 */
export interface TaskLead {
  repo: string;
  task: string;
  projectId: string;
  model: string;
  /** The team the session was made in, which its tabs are in too. */
  teamId?: string;
}

/** A PR bot's review of a pull request (prBotRuns.ts): it reads it in a worktree of its own at its newest commit (`cwd`), and gives its verdict. */
export interface ReviewAccess {
  cwd: string;
  bot: { id: string; name: string };
  instructions: string;
  pr: ReviewedPr;
  /** What the pull request changes: from where its work starts, to its newest commit. */
  range: { from: string; to: string };
  learnings: BotLearning[];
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

/** What a tool that asks the user says of it: not that they're asked, as with Full access nobody is. */
export const ASKS = "Void asks the user for permission when it needs to.";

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
export async function located(ctx: Pick<WorktreeContext, "cwd">, file: string): Promise<{ full: string; outside: boolean; failed: Error | null }> {
  const given = path.resolve(ctx.cwd, file);
  // The worktree as it is on disk is where its links are followed from: one reached through a link onto a share (~/code ->
  // /net/<host>/code) has that share's names looked at, as one there by its own path does. A file in it by its words is
  // walked from there (as findFiles' are), not from the top again: a worktree whose path, as it is, is another share's words
  // (a Mac's /home/<name>, /System/Volumes/Data/home/<name>) would have every file of it on another computer, as given. Its
  // share by its words is its own too: a link there by the worktree's path (/home/<name>/proj/y) is followed on.
  const root = await worktreeOnDisk(ctx.cwd);
  const from = inFolder(ctx.cwd, given) ? path.join(root, path.relative(ctx.cwd, given)) : given;
  const full = await onDisk(from, [root, ctx.cwd]).catch((err: unknown) => (err instanceof Error ? err : new Error(`Couldn't look at ${given}.`)));
  // Where it leads not to be found (no access, links in a loop): asked of as it's given, then failed (`failed`), so nothing
  // on disk is told of before the user's asked.
  if (full instanceof Error) return { full: given, outside: true, failed: full };
  return { full, outside: !inFolder(root, full), failed: null };
}

/**
 * A worktree (or any folder) as it is on disk: walked once from its own path, then again from where that leads with that as
 * its home, so a link onto a share (~/code -> /net/<host>/code) is followed on the share too. As given, if it can't be.
 */
export async function worktreeOnDisk(folder: string): Promise<string> {
  const base = await onDisk(path.resolve(folder), folder).catch(() => path.resolve(folder));
  return onDisk(base, base).catch(() => base);
}

/** Whether `full` is in `folder` by their words (a name like "..foo" in it is; "..", or another drive, isn't). */
export const inFolder = (folder: string, full: string): boolean => {
  const relative = path.relative(folder, full);
  return relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
};

/**
 * Paths that reach another computer as they're looked at, which nothing here looks at before the user's asked: Windows'
 * \\server\share (looked at, it's sent the user's login), and what the Mac and Linux mount by themselves (/net/<host>). Each
 * names its share: what's on one is one computer's. The Mac's are found as its disk finds names, whatever their case, by
 * Unicode's folding (U+017F is "s", the Kelvin sign "k"), and its ligatures U+FB05 and U+FB06 as "st", which no flag folds
 * (one letter for two): one written so is mounted all the same as it's looked at. Those are all the spellings it takes of
 * these words, tried letter by letter (Dec 23).
 */
const SHARES: Partial<Record<string, RegExp>> = {
  win32: /^[\\/]{2}[^\\/]*(?:[\\/]+[^\\/]*)?/,
  darwin: /^(?:\/Sy(?:st|[\u{FB05}\u{FB06}])em\/Volumes\/Data)?\/(?:(?:net|home)(?:\/[^/]+)?|Network(?:\/[^/]+){0,2})(?=\/|$)/iu,
};
const SHARE = SHARES[process.platform] ?? /^\/(?:net|misc)(?:\/[^/]+)?(?=\/|$)/;
/** Windows' \\?\UNC\server\share and \\.\UNC\server\share, which are \\server\share. */
const LONG_UNC = /^[\\/]{2}[?.][\\/]UNC[\\/]/i;
const plainUnc = (full: string): string => full.replace(LONG_UNC, "\\\\");
const shareOf = (full: string): string | null => {
  const share = SHARE.exec(plainUnc(full))?.[0];
  if (share === undefined) return null;
  // The Mac's and Windows' names are the same whatever their case (ASCII's: a name with another letter, such as the Kelvin sign
  // for "K", can be another computer's), Windows' whichever way their slashes lean.
  return process.platform === "linux" ? share : share.replaceAll("/", path.sep).replace(/[A-Z]+/g, (upper) => upper.toLowerCase());
};
export const isRemote = (full: string): boolean => shareOf(full) !== null;
/** A worktree, which may be on a share of its own; or its paths, each one's share its own (as given, and as it is on disk). */
export type Home = string | readonly string[] | null;
const homeShares = (home: Home): (string | null)[] => (typeof home === "string" ? [home] : (home ?? [])).map((h) => shareOf(path.resolve(h)));
/** Whether `full` is on another computer than `home`: not to be looked at. */
export const elsewhere = (full: string, home: Home = null): boolean => {
  const share = shareOf(full);
  return share !== null && !homeShares(home).includes(share);
};
/** Whether `full` is a name above `home`'s share, on the way to it (/net, above /net/<host>): gone through, never looked at. */
const towards = (full: string, home: Home): boolean => {
  const here = shareOf(full);
  return here !== null && homeShares(home).some((share) => share?.startsWith(`${here}${path.sep}`) === true);
};
const NAMES = process.platform === "win32" ? /[\\/]+/ : /\/+/;

/** A name that isn't there: null. Any other failure to look at it is an error. */
const notThere = (err: unknown): null => {
  if (err instanceof Error && "code" in err && err.code === "ENOENT") return null;
  throw err;
};

/** A name looked at, not followed (lstat): null if it isn't there. One a call shares (findFiles') looks at each name once. */
export type Look = (name: string) => Promise<Stats | null>;
export const lookAt: Look = (name) => lstat(name).catch(notThere);

/**
 * Where onDisk's walk ends: the last name that's there (`at`, links followed) and those after it that aren't; or, on another
 * computer, the path as given (never looked at).
 */
export type Walked = string | { at: string; missing: string[] };

/**
 * `full` (absolute) with each link in it followed, as far as there's anything there, then the rest as given: a link to what
 * isn't there yet too (where a write through it would make it). Only a name that isn't there, or is there but isn't a link,
 * is kept as given. Any other failure to look at one (no access, a path too long) is an error, never a name kept unlooked at,
 * which its use would follow; so are more than 40 links. Each name's looked at in turn, from the root: under a name that isn't
 * there, ".." goes back up by its words ("x/..", which the system won't follow, is where it was), and what comes after is looked
 * at there. A name on another computer (isRemote) isn't looked at, unless it's on `home`'s share (a worktree that's on one, whose
 * links are followed as any worktree's are): from there the path's as given, so long as it stays there.
 */
export async function onDisk(full: string, home: Home = null): Promise<string> {
  const end = await walk(full, home, lookAt, top(full));
  return typeof end === "string" ? end : path.join(await realpath(end.at), ...end.missing);
}

/**
 * Where onDisk's walk of `full` starts: its root, and its names after it. On a share, the share's own path (\\server\share,
 * /net/<host>, /home/<name>): the names above it are this computer's way to it, another computer's each (walk), and the
 * worktree's share is looked at only from there.
 */
export function top(full: string): { at: string; names: string[] } {
  const plain = plainUnc(full);
  const at = (isRemote(plain) ? SHARE.exec(plain)?.[0] : undefined) ?? path.parse(plain).root;
  return { at, names: plain.slice(at.length).split(NAMES).filter(Boolean) };
}

/**
 * onDisk's walk, each name looked at with `look`, where it ends (Walked) given for its caller to finish. From `start`: the
 * root (top), or a folder as onDisk has it (no link in it) with `full`'s names after it, the names above it not looked at
 * again (findFiles: its worktree's).
 */
export async function walk(full: string, home: Home, look: Look, start: { at: string; names: string[] }): Promise<Walked> {
  if (elsewhere(full, home)) return full;
  let { at } = start;
  const rest = [...start.names];
  const missing: string[] = [];
  for (let links = 0, name = rest.shift(); name !== undefined; name = rest.shift()) {
    if (name === "..") {
      if (missing.pop() === undefined) at = path.dirname(at);
    } else if (missing.length > 0) missing.push(name);
    else if (name !== ".") {
      const next = path.join(at, name);
      // On the way to the worktree's share (a link's whole path to it, or one up past its mount point): gone through.
      if (towards(next, home)) {
        at = next;
        continue;
      }
      if (elsewhere(next, home)) return away(next, rest, full, home);
      const info = await look(next);
      if (!info) missing.push(name);
      else if (!info.isSymbolicLink()) at = next;
      else {
        if (++links > 40) throw new Error(`Too many links in ${full}.`);
        const to = await readlink(next);
        if (path.isAbsolute(to)) at = path.parse(to).root;
        if (elsewhere(at, home)) return away(at, [to.slice(at.length), ...rest], full, home);
        rest.unshift(...to.slice(path.isAbsolute(to) ? at.length : 0).split(NAMES).filter(Boolean));
      }
    }
  }
  return { at, missing };
}

/**
 * A path on from another computer's name, as given, never looked at, so long as it stays there: one that comes back off it
 * (".."), onto this computer or the worktree's share, where it'd be taken for what it isn't, is an error.
 */
function away(at: string, rest: string[], full: string, home: Home): string {
  const there = path.join(at, ...rest);
  if (!elsewhere(there, home)) throw new Error(`${full} goes onto another computer and back.`);
  return there;
}

/** `file` as it is on disk, if that's in `folder` as it is (a link in it to elsewhere isn't); else null. */
export async function realIn(folder: string, file: string): Promise<string | null> {
  // Each as onDisk has it, then as it is, if it's there: nothing on another computer than the folder's (as it is) is looked at.
  const real = async (p: string, home: string) => {
    const at = await onDisk(path.resolve(p), home).catch(() => null);
    return at === null || elsewhere(at, home) ? null : realpath(at).catch(() => null);
  };
  const base = await worktreeOnDisk(folder);
  const of = await real(base, base);
  // One in it by its words walked from it as it is, as located's is.
  const found = of === null ? null : await real(inFolder(folder, file) ? path.join(of, path.relative(folder, file)) : file, of);
  return found && of && inFolder(of, found) ? found : null;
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
