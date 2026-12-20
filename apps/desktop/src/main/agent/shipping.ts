import { z } from "zod";
import { internalPrompt, type InternalPromptId } from "../../shared/internalPrompts";
import type { GitAsk, GitPermissions, GitStep, Proposal } from "../../shared/types";
import { branchPullRequests, pullRequestChecks } from "../github";
import { gitPermissions } from "../gitPermissions";
import { defaultBranchOf } from "../status";
import type { Store } from "../store";
import { COMMIT, commitPush, pushCommand, quote, type CommitPush } from "./commitPush";
import { createFlags, creditedBody, plainCommands, previewBody } from "./gitCommands";
import { cancelMerge, watchMerge } from "./mergeWatch";
import { branchOf, cantOpen, headOf, mergeTarget, nextStep, originOf, standing, validDestination, type Standing } from "./shippingState";
import { tool, type TaskLead, type ToolContext } from "./context";

/**
 * A Main agent's say over its task's work (docs/design.md, GitHub instructions): what the user lets it do with it
 * (user_git_preferences: commit, push, open its pull request and merge it, each of its own accord or asked first); a step it
 * proposes (propose_commit, propose_push, propose_create_pr, propose_merge_pr: a card in the conversation), taken by itself once
 * the user says yes (where its task is on the board is the user's alone). What it's told of these: agent/index.ts. Its
 * commands are held to the user's word (gate): a step they want asked first runs only once they've said yes to it.
 */

/** Each step as the model's told it may take it: yes (of its own accord), ask first (propose it), or no (never). */
type Leave = "yes" | "ask first" | "no";
function leave(on: boolean, ask: GitAsk): Leave {
  if (!on) return "no";
  return ask === "allow" ? "yes" : "ask first";
}

/** Each step as the user lets the AI take it (pull requests only with commits: a pull request is of commits). */
function leaves(p: GitPermissions): Record<GitStep, Leave> {
  const prs = p.commits && p.prs;
  return { commit: leave(p.commits, p.commit), push: leave(p.commits, p.push), create_pr: leave(prs, p.create), merge_pr: leave(prs, p.merge) };
}

/** What the AI follows to take each step: its internal prompt (internalPrompts.ts), the app's own. */
const HOW: Record<Exclude<GitStep, "commit">, InternalPromptId> = { push: "push", create_pr: "create-pr", merge_pr: "merge-pr" };

const NOT_NOW = "The user said not now: don't take this step, or propose it again, unless they ask or the work changes.";
const AFTER: Record<GitStep, string> = {
  commit: "After success refresh user_git_preferences and call propose_push when applicable.",
  push: "After success refresh user_git_preferences. Once reviewers pass, call propose_create_pr or, for an existing PR, propose_merge_pr.",
  create_pr: "After success call propose_merge_pr immediately, including when checks are pending.",
  merge_pr: "Report the result to the user.",
};

type Approval = { step: GitStep; at: Standing; card: Proposed["card"]; automatic: boolean; commit: CommitPush | null };
const yeses = new Map<string, Approval>();
/** A chat's turn ended: what it was said yes to goes with it. */
export const turnOver = (threadId: string): void => void yeses.delete(threadId);

/** A step proposed: its card, and why it can't be taken now, if it can't (`no`). */
type Proposed = { step: GitStep; card: Omit<Proposal, "kind" | "step">; no: string | null };

function approvedNote(automatic: boolean, step: GitStep, push: Proposal["push"]): string {
  const decision = automatic ? "Allowed without asking." : "The user said yes.";
  const after = push && push.source !== push.destination ? "Report the push to the requested branch. Only continue to a PR if requested." : AFTER[step];
  return `${decision} Run the command once with Void's bash tool in the task folder. ${after}`;
}

/** The step proposed, as the user lets it be taken: not at all (`no`, why), of its own accord, or on the card's yes. */
async function propose(ctx: ToolContext & { lead: TaskLead }, toolCallId: string, at: Standing, { step, card, no }: Proposed) {
  const left = leaves(await gitPermissions(ctx.lead.projectId, ctx.lead.teamId));
  if (no !== null) return { approved: false, note: no };
  if (left[step] === "no") return { approved: false, note: NEVER[step] };
  if (step === "push" && card.commit && (left.commit !== "ask first" || left.push !== "ask first")) {
    return { approved: false, note: "Call propose_commit first, then propose_push. Each step has its own permission." };
  }
  const commit = card.commit ? await commitPush(ctx.lead.task, card.commit, card.push) : null;
  const how = step === "commit" ? "Commit only the files shown. Leave other staged work alone." : internalPrompt(HOW[step]);
  const automatic = left[step] === "yes";
  yeses.delete(ctx.threadId);
  if (!automatic) {
    const preview = step === "create_pr" ? { ...card, description: previewBody(card.description) } : card;
    const answer = await ctx.ask(toolCallId, { kind: "proposal", step, ...preview });
    if (answer !== true || ctx.signal.aborted) return { approved: false, note: NOT_NOW };
  }
  yeses.set(ctx.threadId, { step, at, card, automatic, commit });
  return { approved: true, note: approvedNote(automatic, step, card.push), how, ...(commit && { command: commit.command }) };
}

/** Why a step's never taken, as the user's instructions say. */
const NEVER: Record<GitStep, string> = {
  commit: "The user's GitHub instructions say you don't commit this task's work. Leave it uncommitted and bring your agents' work in with git merge --squash, without committing.",
  push: "The user's GitHub instructions say you don't commit this task's work, so there's nothing of yours to push.",
  create_pr: "The user's GitHub instructions say you don't make pull requests for this task's work.",
  merge_pr: "The user's GitHub instructions say you don't make pull requests for this task's work.",
};

/** Commits already published elsewhere can still be pushed to another destination. */
function cantPush(at: Standing, destination: string | undefined, commit: Proposal["commit"]): string | null {
  if (!at.has_origin) return "This repository has no origin to push to.";
  if (at.origin.includes("\n")) return "Origin has multiple push destinations. Confirm the target with the user first.";
  if (!at.head) return "The task's branch has no commit to push.";
  if (commit || at.commits_not_pushed > 0 || destination !== undefined) return null;
  return at.uncommitted_files ? "Call propose_commit for the completed change first." : "There's nothing to push.";
}

const SUMMARY = z.string().describe("What it ships and why now, in a sentence or two the user reads on the card");

function pushTool(ctx: ToolContext & { lead: TaskLead }, here: () => Promise<Standing>) {
  return tool({
    description: "Call when this task's commits are ready to push. Set destination when the user requests a specific branch. Run the returned command exactly once. Only include commit when explicitly asked to offer a combined Commit and push and both steps require approval. Stop on Not now.",
    inputSchema: z.object({
      summary: SUMMARY,
      destination: z.string().optional().describe("Branch on origin, e.g. release/v2. Omit for the current branch. Leave out origin/ and refs/heads/."),
      commit: COMMIT.optional(),
    }),
    execute: async ({ summary, destination, commit }, { toolCallId }) => {
      const at = await here();
      if (!at.branch) return { approved: false, note: "The task's worktree isn't on a branch." };
      const push = { source: at.branch, destination: destination ?? at.branch };
      if (!(await validDestination(ctx.lead.task, push.destination))) {
        return { approved: false, note: "Use a single valid destination branch name on origin, without a refspec or refs/ prefix." };
      }
      const title = `${commit ? "Commit and push" : "Push"} to origin/${push.destination}`;
      const card = { title, description: summary, push, ...(commit && { commit }) };
      const result = await propose(ctx, toolCallId, at, { step: "push", card, no: cantPush(at, destination, commit) });
      return { ...result, branch: at.branch, destination: push.destination, ...(result.approved && !commit && { command: pushCommand(push) }) };
    },
  });
}

export function shippingTools(context: ToolContext, store: Store, lead: TaskLead) {
  const ctx = { ...context, lead };
  const here = (): Promise<Standing> => standing(lead, store);
  return {
    user_git_preferences: tool({
      description:
        "Call as soon as the requested change is complete and checked, without waiting for the user to ask about Git. Returns the current branch, origin availability, commits, outstanding changes, pull request, unmerged agent work and permissions. Use each proposal tool in order. Yes runs without asking, ask first shows a card, no stops the sequence. Refresh after each success.",
      inputSchema: z.object({}),
      execute: async () => {
        const permissions = await gitPermissions(lead.projectId, lead.teamId);
        const steps = leaves(permissions);
        // The push URL is private. It can contain credentials.
        const at = await here();
        const { origin: _origin, ...work } = at;
        return {
          steps,
          next: nextStep(at, steps),
          ...(!permissions.commits && { note: "Leave the work uncommitted for the user: bring your agents' work in without committing (git merge --squash, no commit)." }),
          ...(permissions.commits && !permissions.prs && { note: "This task's work ships by pushing its branch: no pull requests." }),
          work,
        };
      },
    }),
    propose_commit: tool({
      description: "As soon as the requested change is complete and checked, call this before staging. Include only the completed change. Shows Commit for ask first or returns the command automatically for yes. Run only the exact approved command, then refresh preferences. Stop on Not now.",
      inputSchema: z.object({ summary: SUMMARY, commit: COMMIT }),
      execute: async ({ summary, commit }, { toolCallId }) => {
        const at = await here();
        const card = { title: `Commit to ${at.branch ?? "this branch"}`, description: summary, commit };
        return propose(ctx, toolCallId, at, { step: "commit", card, no: at.branch ? null : "The task has no branch." });
      },
    }),
    propose_push: pushTool(ctx, here),
    propose_create_pr: tool({
      description:
        "Call proactively once the task branch is pushed and reviewers pass. Shows Create PR for ask first or returns the command automatically for yes. After success call propose_merge_pr immediately. Stop on Not now.",
      inputSchema: z.object({ title: z.string().describe("The pull request's title"), description: z.string().describe("Its description, in Markdown, as you'll open it") }),
      execute: async ({ title, description }, { toolCallId }) => {
        const at = await here();
        const card = { title, description: creditedBody(description), base: at.base };
        const result = await propose(ctx, toolCallId, at, { step: "create_pr", card, no: cantOpen(at) });
        if (!result.approved || !at.branch || !at.base) return result;
        const command = `gh pr create --base ${quote(at.base)} --head ${quote(at.branch)} --title ${quote(title)} --body ${quote(card.description)}`;
        return { ...result, into: at.base, title, description: card.description, command };
      },
    }),
    propose_merge_pr: tool({
      description:
        "Call for this task's newly opened or updated PR once project reviewers pass. If checks are pending, Void watches them in the background. Once green, shows Merge PR for ask first or returns the merge command automatically for yes. Stop on Not now.",
      inputSchema: z.object({ summary: SUMMARY }),
      execute: async ({ summary }, { toolCallId }) => {
        const at = await here();
        const target = mergeTarget(at);
        await cancelMerge(ctx.threadId);
        if (!target) return { approved: false, note: "Merge requires an open, non-draft PR for the pushed, integrated task branch." };
        if (leaves(await gitPermissions(lead.projectId, lead.teamId)).merge_pr === "no") return { approved: false, note: NEVER.merge_pr };
        const checks = await pullRequestChecks(lead.task, target);
        if (checks === "changed" || ctx.signal.aborted) return { approved: false, note: "The PR or its head changed. Refresh user_git_preferences." };
        if (checks !== "ready") {
          await watchMerge(ctx.threadId, lead, target);
          return { approved: false, watching: true, checks, note: "Void will watch this commit for up to 24 hours and notify you if checks pass. Tell the user the current status and finish your turn without polling." };
        }
        const card = { title: `Merge PR #${target.number} into ${target.base}`, description: summary };
        const result = await propose(ctx, toolCallId, at, { step: "merge_pr", card, no: null });
        const command = `gh pr merge ${target.number} --squash --match-head-commit ${target.head}`;
        return { ...result, pull_request: at.pull_request, ...(result.approved && { command, strategy: "Replace --squash with --merge or --rebase if required by the project." }) };
      },
    }),
  };
}

const ASK_FIRST: Record<GitStep, string> = {
  commit: "Propose this commit first (propose_commit). Do not stage or commit until the user accepts.",
  push: "Use the exact command returned for the approved push. For a different branch, propose it first (propose_push) with destination set to the requested branch name.",
  create_pr: "Call propose_create_pr to verify the pushed branch and get approval if needed. Use its command with the exact head and base.",
  merge_pr: "Call propose_merge_pr first to verify all checks and get approval if needed. Use the returned command for the exact passing commit.",
};
const AGENTS_DONT = "Pushing and pull requests are your Main agent's: when your work's ready, say so in your report.";

/** The commands subject to GitHub instructions, including commands with global options and shell wrappers. */
const GIT = String.raw`\bgit(?:\.exe)?(?:\s+(?:-[cC]\s*(?:"[^"]*"|'[^']*'|[^'"\s]\S*)|--[\w.-]+(?:=\S+)?|-(?![cC])[\w.-]+))*\s+`;
const GH = String.raw`\bgh(?:\.exe)?(?:\s+(?:-R\s*|--repo[=\s]+)\S+)?\s+pr(?:\s+(?:-R\s*|--repo[=\s]+)\S+)?\s+`;
const COMMANDS: [GitStep, RegExp][] = [
  ["commit", new RegExp(`${GIT}commit(?![\\w-])`, "i")],
  ["push", new RegExp(`${GIT}push(?![\\w-])`, "i")],
  ["create_pr", new RegExp(`${GH}create(?![\\w-])`, "i")],
  ["merge_pr", new RegExp(`${GH}merge(?![\\w-])`, "i")],
];
const SHELL_TOOLS = new Set(["bash", "Run command", "run_in_terminal", "start_preview"]);

const PUSH_FLAGS = new Set(["--set-upstream", "-u", "-q", "--quiet", "--verbose", "-v", "--progress"]);
function matchesPush(words: string[], { at, card }: Approval): boolean {
  const { push } = card;
  if (words[0] !== "git" || words[1] !== "push" || !push || push.source !== at.branch) return false;
  // For another branch require the full destination ref. A short name could resolve to a tag. Never set upstream here.
  if (push.destination !== push.source) return words.length === 4 && words[2] === "origin" && words[3] === `HEAD:refs/heads/${push.destination}`;
  const [remote, ref, ...rest] = words.slice(2).filter((arg) => !PUSH_FLAGS.has(arg));
  if (remote !== "origin" || !ref || rest.length) return false;
  const [from, into = push.source, ...extra] = ref.split(":");
  const own = (name: string | undefined) => name === push.source || name === `refs/heads/${push.source}`;
  return !extra.length && (from === "HEAD" || own(from)) && own(into);
}

function matchesCreate(args: string[], { at, card }: Approval): boolean {
  const flags = createFlags(args)?.flags;
  if (!flags || !at.branch) return false;
  return (flags.get("--base") ?? null) === at.base && flags.get("--head") === at.branch && flags.get("--title") === card.title && flags.get("--body") === card.description;
}

const MERGE_FLAGS = new Set(["--merge", "-m", "--squash", "-s", "--rebase", "-r"]);
function matchesPR(words: string[], yes: Approval): boolean {
  if (words[0] !== "gh" || words[1] !== "pr") return false;
  if (yes.step === "create_pr") return words[2] === "create" && matchesCreate(words.slice(3), yes);
  const pr = yes.at.pull_request;
  if (yes.step !== "merge_pr" || words[2] !== "merge" || !pr) return false;
  const [target, method, flag, head] = words.slice(3);
  return words.length === 7 && (target === String(pr.number) || target === pr.url) && !!method && MERGE_FLAGS.has(method) && flag === "--match-head-commit" && head === yes.at.head;
}

/** A model may explicitly select its current folder. No other change of directory belongs to the card. */
function inTask(command: string, task: string): string[][] | null {
  const lines = plainCommands(command)?.map((line) => line.words);
  if (!lines) return null;
  const here = (arg: string | undefined) => arg === task || arg === ".";
  const [first] = lines;
  if (first?.length === 2 && first[0] === "cd" && here(first[1])) lines.shift();
  return lines.map((args) => args[0] === "git" && args[1] === "-C" && here(args[2]) ? ["git", ...args.slice(3)] : args);
}

/** Recheck the exact branch tip, files and destination immediately before using a proposal. */
async function stillMatches({ task, repo }: TaskLead, { step, at, commit, card }: Approval): Promise<boolean> {
  const [branch, origin, head] = await Promise.all([branchOf(task), originOf(task), headOf(task)]);
  if (branch !== at.branch || origin !== at.origin || !head || head !== at.head) return false;
  if (commit && card.commit) {
    const current = await commitPush(task, card.commit, card.push).catch(() => null);
    return current?.head === commit.head && current.command === commit.command && current.versions === commit.versions;
  }
  if (step === "push") return true;
  if (step === "create_pr") {
    const prs = await branchPullRequests(task, branch);
    return !!prs && !prs.some((pr) => pr.state === "OPEN") && (await defaultBranchOf(repo)) === at.base;
  }
  const target = mergeTarget(at);
  return !!target && (await pullRequestChecks(task, target)) === "ready";
}

/** Consume a card only after all async checks. Concurrent commands can't both spend the same approval. */
async function redeem(ctx: ToolContext, lead: TaskLead, yes: Approval, step: GitStep): Promise<void> {
  const current = await stillMatches(lead, yes);
  if (ctx.signal.aborted || yeses.get(ctx.threadId) !== yes) throw new Error(ASK_FIRST[step]);
  yeses.delete(ctx.threadId);
  if (!current) throw new Error("The files, branch, remote or pull request changed or couldn't be verified. Review the change and check user_git_preferences before proposing again.");
}

function stepsIn(command: string) {
  const bare = command.replace(/\\\r?\n/g, "").replace(/['"\\]/g, "");
  return COMMANDS.filter(([, pattern]) => pattern.test(command) || pattern.test(bare)).map(([step]) => step);
}

async function consumeApproval(ctx: ToolContext & { lead: TaskLead }, tool: string, command: string, left: ReturnType<typeof leaves>): Promise<boolean> {
  const yes = yeses.get(ctx.threadId);
  if (!yes || left[yes.step] === "no" || (tool !== "bash" && tool !== "Run command")) return false;
  if (yes.automatic && left[yes.step] !== "yes") return false;
  const approved = matchesApproval(ctx.lead.task, tool, command, yes);
  if (!approved) return false;
  await redeem(ctx, ctx.lead, yes, approved);
  return true;
}

function matchesApproval(task: string, tool: string, command: string, yes: Approval): GitStep | null {
  if (yes.commit) return tool === "bash" && command === yes.commit.command ? yes.step : null;
  const lines = inTask(command, task);
  const first = lines?.[0];
  if (!first || lines.length !== 1) return null;
  return (yes.step === "push" ? matchesPush(first, yes) : matchesPR(first, yes)) ? yes.step : null;
}

/** Only an exact proposal can skip ordinary command approval. Terminals and previews can run elsewhere or later. */
export async function gate(ctx: ToolContext, tool: string, command: string): Promise<"pass" | "ask"> {
  if (!SHELL_TOOLS.has(tool)) return "ask";
  const steps = stepsIn(command);
  if (steps.length === 0) return "ask";
  if (!ctx.lead) {
    if ((ctx.branch || ctx.background || ctx.review) && steps.some((s) => s !== "commit")) throw new Error(AGENTS_DONT);
    return "ask";
  }
  const left = leaves(await gitPermissions(ctx.lead.projectId, ctx.lead.teamId));
  for (const step of steps) {
    if (left[step] === "no") throw new Error(NEVER[step]);
  }
  if (await consumeApproval({ ...ctx, lead: ctx.lead }, tool, command, left)) return "pass";
  for (const step of steps) {
    if (left[step] === "ask first" || step === "create_pr" || step === "merge_pr") throw new Error(ASK_FIRST[step]);
  }
  return "ask";
}
