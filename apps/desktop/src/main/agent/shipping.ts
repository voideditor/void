import { z } from "zod";
import type { GitAsk, GitPermissions, GitStep, Proposal, SkillId } from "../../shared/types";
import { git } from "../git";
import { branchPullRequests } from "../github";
import { gitPermissions } from "../gitPermissions";
import { skillText } from "../skills";
import { baseOf, defaultBranchOf } from "../status";
import type { Store } from "../store";
import { COMMIT, commitPush, type CommitPush } from "./commitPush";
import { createFlags, creditedBody, plainCommands, previewBody } from "./gitCommands";
import { tool, type TaskLead, type ToolContext } from "./context";

/**
 * A Main agent's say over its task's work (docs/design.md, GitHub instructions): what the user lets it do with it
 * (user_git_preferences: commit, push, open its pull request and merge it, each of its own accord or asked first); a step it
 * proposes (propose_push, propose_create_pr, propose_merge_pr: a card in the conversation), taken by itself once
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
function leaves(p: GitPermissions): Record<"commit" | GitStep, Leave> {
  const prs = p.commits && p.prs;
  return { commit: p.commits ? "yes" : "no", push: leave(p.commits, p.push), create_pr: leave(prs, p.create), merge_pr: leave(prs, p.merge) };
}

/** What the AI follows to take each step (Settings › Skills, the user's to change). */
const SKILLS: Record<GitStep, SkillId> = { push: "push", create_pr: "create-pr", merge_pr: "merge-pr" };

const NOT_NOW = "The user said not now: don't take this step, or propose it again, unless they ask or the work changes.";
const SAID_YES = "The user said yes: take the step now, yourself, as `how` says; run the approved command once in the task folder. Push with git push -u origin HEAD, open with gh pr create --base ... --title ... --body ... as shown, or merge with gh pr merge NUMBER. A PR approval includes one push of this branch before the PR step.";
const YOURS = "The user lets you take this step without asking: take it now, as `how` says.";

const read = (cwd: string, ...args: string[]) => git(cwd, ...args).then((out) => out.trim(), () => "");
const branchOf = (task: string) => read(task, "symbolic-ref", "--short", "HEAD");
const originOf = (task: string) => read(task, "remote", "get-url", "--push", "--all", "origin");

/** Where the task's work stands: its branch, the branch its pull request goes into, what's not committed or pushed, its pull request, its agents' branches not merged in. */
async function standing({ repo, task, teamId }: TaskLead, store: Store) {
  const [branch, preferred, status, unpushed, origin, layout] = await Promise.all([
    branchOf(task),
    defaultBranchOf(repo),
    read(task, "status", "--porcelain"),
    read(task, "rev-list", "--count", "HEAD", "--not", "--remotes"),
    originOf(task),
    store.layout(),
  ]);
  // An existing PR may have been retargeted, or just opened in this turn. Don't use the board's minute-old list.
  const prs = branch ? await branchPullRequests(task, branch) : null;
  const open = prs?.find((p) => p.state === "OPEN");
  const pr = open ?? prs?.[0];
  const base = open?.baseRefName ?? preferred;
  const since = await baseOf(task, base, undefined, teamId);
  const commits = since ? await read(task, "rev-list", "--count", `${since}..HEAD`) : "0";
  const agents = await Promise.all(
    Object.entries(layout.branches)
      .filter(([, of]) => of === task)
      .map(async ([path]) => {
        const name = await read(path, "symbolic-ref", "--short", "HEAD");
        return { branch: name, commits_not_merged: name ? Number(await read(task, "rev-list", "--count", `HEAD..${name}`)) || 0 : 0 };
      }),
  );
  return {
    branch: branch || null,
    base,
    origin,
    has_origin: origin !== "",
    commits: Number(commits) || 0,
    uncommitted_files: status.split("\n").filter(Boolean).length,
    commits_not_pushed: Number(unpushed) || 0,
    pull_request: pr ? { number: pr.number, url: pr.url, base: pr.baseRefName, state: pr.state.toLowerCase() } : null,
    agents_not_merged: agents.filter((a) => a.commits_not_merged > 0),
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

/** Only a card the user accepted can authorize a command. One PR action can have one push before it. */
type Approval = { step: GitStep; at: Standing; card: Proposed["card"]; push: boolean; combined: CommitPush | null };
const yeses = new Map<string, Approval>();
/** A chat's turn ended: what it was said yes to goes with it. */
export const turnOver = (threadId: string): void => void yeses.delete(threadId);

/** A step proposed: its card, and why it can't be taken now, if it can't (`no`). */
type Proposed = { step: GitStep; card: Omit<Proposal, "kind" | "step">; no: string | null };

/** The step proposed, as the user lets it be taken: not at all (`no`, why), of its own accord, or on the card's yes. */
async function propose(ctx: ToolContext & { lead: TaskLead }, toolCallId: string, at: Standing, { step, card, no }: Proposed) {
  const how = await skillText(SKILLS[step]);
  const left = leaves(await gitPermissions(ctx.lead.projectId, ctx.lead.teamId))[step];
  if (no !== null || left === "no") return { approved: false, note: no ?? NEVER[step] };
  const combined = card.commit ? await commitPush(ctx.lead.task, card.commit) : null;
  if (left === "yes") return { approved: true, note: YOURS, how, ...(combined && { command: combined.command }) };
  yeses.delete(ctx.threadId);
  const preview = step === "create_pr" ? { ...card, description: previewBody(card.description) } : card;
  const answer = await ctx.ask(toolCallId, { kind: "proposal", step, ...preview });
  if (answer !== true || ctx.signal.aborted) return { approved: false, note: NOT_NOW };
  yeses.set(ctx.threadId, { step, at, card, push: true, combined });
  if (combined) return { approved: true, note: "The user approved this commit and push. Run command exactly once with Void's bash tool in the task folder. Do not stage, commit or push separately.", command: combined.command, how };
  return { approved: true, note: SAID_YES, how };
}

/** Why a step's never taken, as the user's instructions say. */
const NEVER: Record<GitStep, string> = {
  push: "The user's GitHub instructions say you don't commit this task's work, so there's nothing of yours to push.",
  create_pr: "The user's GitHub instructions say you don't make pull requests for this task's work.",
  merge_pr: "The user's GitHub instructions say you don't make pull requests for this task's work.",
};

/** Why the task's branch can't be pushed, if it can't: it's on none, there's no origin, or nothing's to be pushed. */
function cantPush(at: Standing, commit: Proposal["commit"]): string | null {
  if (!at.branch) return "The task's worktree isn't on a branch.";
  if (!at.has_origin) return "This repository has no origin to push to.";
  if (commit || at.commits_not_pushed > 0) return null;
  return at.uncommitted_files ? "For uncommitted work, call propose_push with commit.message and commit.files for the completed change." : "There's nothing to push.";
}

/** Why the task's pull request can't be opened, if it can't: it's on no branch, one's open, or it has no work of its own. */
function cantOpen(at: Standing): string | null {
  if (!at.branch) return "The task's worktree isn't on a branch.";
  if (at.pull_request?.state === "open") return `PR #${at.pull_request.number} is open for this branch already: push to it, or propose_merge_pr.`;
  return at.commits + at.uncommitted_files > 0 ? null : "There's nothing to open a pull request of: this branch has no work of its own.";
}

const SUMMARY = z.string().describe("What it ships and why now, in a sentence or two the user reads on the card");

export function shippingTools(context: ToolContext, store: Store, lead: TaskLead) {
  const ctx = { ...context, lead };
  const here = (): Promise<Standing> => standing(lead, store);
  return {
    user_git_preferences: tool({
      description:
        "Call as soon as the requested change is complete and checked, without waiting for the user to ask about Git. Returns the current branch, origin availability, commits, outstanding changes, pull request, unmerged agent work and permissions. For each step, yes means allowed, ask first means use its proposal tool, and no means never.",
      inputSchema: z.object({}),
      execute: async () => {
        const permissions = await gitPermissions(lead.projectId, lead.teamId);
        const steps = leaves(permissions);
        // The push URL is private. It can contain credentials.
        const { origin, ...work } = await here();
        return {
          steps,
          ...(steps.push === "ask first" && work.branch && work.has_origin && (work.uncommitted_files || work.commits_not_pushed) && {
            next: "If the requested work is complete and checked, offer propose_push now. Include commit with the exact files and message for uncommitted changes. Respect user restrictions, prior declines and unrelated work.",
          }),
          ...(!permissions.commits && { note: "Leave the work uncommitted for the user: bring your agents' work in without committing (git merge --squash, no commit)." }),
          ...(permissions.commits && !permissions.prs && { note: "This task's work ships by pushing its branch: no pull requests." }),
          work,
        };
      },
    }),
    propose_push: tool({
      description:
        "As soon as the requested change is complete and checked, proactively offer this card when Push is ask first. Do not wait for the user to ask. Include commit for uncommitted work to offer Commit and push in one click. Omit commit for already committed work. Follow the approved result. After Not now, do nothing until asked or the work changes.",
      inputSchema: z.object({ summary: SUMMARY, commit: COMMIT.optional() }),
      execute: async ({ summary, commit }, { toolCallId }) => {
        const at = await here();
        const title = `${commit ? "Commit and push" : "Push"} ${at.branch ?? "this branch"}`;
        const card = { title, description: summary, ...(commit && { commit }) };
        return { ...(await propose(ctx, toolCallId, at, { step: "push", card, no: cantPush(at, commit) })), branch: at.branch };
      },
    }),
    propose_create_pr: tool({
      description:
        "Propose opening this task's pull request, when its work is ready for one (its agents' work merged in, its project checks passing) and the user's GitHub instructions say to ask first (user_git_preferences). It shows them a card over their input box with the title and description you give, Create PR or Not now, and waits for their answer. Once they say yes, push the branch and open it yourself with gh, into the branch the result names, with the exact title and description returned (including Void credit). Not now: don't open it, or propose it again, unless they ask or the work changes.",
      inputSchema: z.object({ title: z.string().describe("The pull request's title"), description: z.string().describe("Its description, in Markdown, as you'll open it") }),
      execute: async ({ title, description }, { toolCallId }) => {
        const at = await here();
        const card = { title, description: creditedBody(description), base: at.base };
        const result = await propose(ctx, toolCallId, at, { step: "create_pr", card, no: cantOpen(at) });
        return { ...result, into: at.base, ...(result.approved && { title, description: card.description }) };
      },
    }),
    propose_merge_pr: tool({
      description:
        "Propose merging this task's open pull request, when it's ready to merge (its checks green) and the user's GitHub instructions say to ask first (user_git_preferences). It shows them a card over their input box, Merge PR or Not now, and waits for their answer. Once they say yes, merge it yourself with gh, then and there. Not now: don't merge it, or propose it again, unless they ask or the work changes.",
      inputSchema: z.object({ summary: SUMMARY }),
      execute: async ({ summary }, { toolCallId }) => {
        const at = await here();
        const pr = at.pull_request?.state === "open" ? at.pull_request : null;
        const card = { title: `Merge PR #${pr?.number ?? 0} into ${at.base ?? "the default branch"}`, description: summary };
        return { ...(await propose(ctx, toolCallId, at, { step: "merge_pr", card, no: pr ? null : "This task's branch has no open pull request to merge." })), pull_request: pr };
      },
    }),
  };
}

const ASK_FIRST: Record<GitStep, string> = {
  push: "The user's GitHub instructions say to ask before you push: propose it first (propose_push), and push once they say yes.",
  create_pr: "The user's GitHub instructions say to ask before you open a pull request: propose it first (propose_create_pr), and open it once they say yes.",
  merge_pr: "The user's GitHub instructions say to ask before you merge a pull request: propose it first (propose_merge_pr), and merge it once they say yes.",
};
const NO_COMMITS = "The user's GitHub instructions say you don't commit this task's work: leave it uncommitted (bring your agents' work in with git merge --squash, without committing).";
const AGENTS_DONT = "Pushing and pull requests are your Main agent's: when your work's ready, say so in your report (or message_parent).";

/** The commands subject to GitHub instructions, including commands with global options and shell wrappers. */
const GIT = String.raw`\bgit(?:\.exe)?(?:\s+(?:-[cC]\s*(?:"[^"]*"|'[^']*'|[^'"\s]\S*)|--[\w.-]+(?:=\S+)?|-(?![cC])[\w.-]+))*\s+`;
const GH = String.raw`\bgh(?:\.exe)?(?:\s+(?:-R\s*|--repo[=\s]+)\S+)?\s+pr(?:\s+(?:-R\s*|--repo[=\s]+)\S+)?\s+`;
const COMMANDS: [GitStep | "commit", RegExp][] = [
  ["commit", new RegExp(`${GIT}commit(?![\\w-])`, "i")],
  ["push", new RegExp(`${GIT}push(?![\\w-])`, "i")],
  ["create_pr", new RegExp(`${GH}create(?![\\w-])`, "i")],
  ["merge_pr", new RegExp(`${GH}merge(?![\\w-])`, "i")],
];
const SHELL_TOOLS = new Set(["bash", "Run command", "run_in_terminal", "start_preview"]);

const PUSH_FLAGS = new Set(["--set-upstream", "-u", "-q", "--quiet", "--verbose", "-v", "--progress"]);
function matchesPush(words: string[], at: Standing): boolean {
  const { branch, origin } = at;
  if (words[0] !== "git" || words[1] !== "push" || !branch || !origin || origin.includes("\n")) return false;
  const [remote, ref, ...rest] = words.slice(2).filter((arg) => !PUSH_FLAGS.has(arg));
  if (remote !== "origin" || !ref || rest.length) return false;
  const [from, into = branch, ...extra] = ref.split(":");
  const own = (name: string | undefined) => name === branch || name === `refs/heads/${branch}`;
  return !extra.length && (from === "HEAD" || own(from)) && own(into);
}

function matchesCreate(args: string[], { at, card }: Approval): boolean {
  const flags = createFlags(args)?.flags;
  if (!flags || !at.branch) return false;
  return (flags.get("--base") ?? null) === at.base && (flags.get("--head") ?? at.branch) === at.branch && flags.get("--title") === card.title && flags.get("--body") === card.description;
}

const MERGE_FLAGS = new Set(["--merge", "-m", "--squash", "-s", "--rebase", "-r", "--auto"]);
function matchesPR(words: string[], yes: Approval): boolean {
  if (words[0] !== "gh" || words[1] !== "pr") return false;
  if (yes.step === "create_pr") return words[2] === "create" && matchesCreate(words.slice(3), yes);
  const pr = yes.at.pull_request;
  if (yes.step !== "merge_pr" || words[2] !== "merge" || !pr) return false;
  const [target, ...rest] = words.slice(3).filter((arg) => !MERGE_FLAGS.has(arg));
  return rest.length === 0 && (target === String(pr.number) || target === pr.url);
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

/** A second push on the same line can't reuse the first one's approval. */
function approvedStep(lines: string[][], yes: Approval): GitStep | null {
  const [first = [], second] = lines;
  if (lines.length > 2) return null;
  if (yes.push && matchesPush(first, yes.at)) {
    if (!second) return "push";
    return matchesPR(second, yes) ? yes.step : null;
  }
  return !second && matchesPR(first, yes) ? yes.step : null;
}

/** A changed branch, remote or PR target needs a new decision. Ask GitHub again even if the board just refreshed. */
async function stillMatches({ task, repo }: TaskLead, { step, at, combined, card }: Approval): Promise<boolean> {
  const [branch, origin] = await Promise.all([branchOf(task), originOf(task)]);
  if (branch !== at.branch || origin !== at.origin) return false;
  if (combined && card.commit) {
    const current = await commitPush(task, card.commit);
    return current.head === combined.head && current.command === combined.command;
  }
  if (step === "push") return true;
  if (step === "create_pr") return (await defaultBranchOf(repo)) === at.base;
  const target = at.pull_request;
  if (!target) return false;
  const prs = await branchPullRequests(task, branch);
  return !!prs?.some((pr) => pr.state === "OPEN" && pr.url === target.url && pr.number === target.number && pr.baseRefName === at.base);
}

/** Consume a card only after all async checks. Concurrent commands can't both spend the same approval. */
async function redeem(ctx: ToolContext, lead: TaskLead, yes: Approval, step: GitStep): Promise<void> {
  const current = await stillMatches(lead, yes);
  if (ctx.signal.aborted || yeses.get(ctx.threadId) !== yes) throw new Error(ASK_FIRST[step]);
  yeses.delete(ctx.threadId);
  if (!current) throw new Error("The branch, remote or pull request changed or couldn't be verified. Check user_git_preferences and propose again.");
  if (step === "push" && yes.step !== "push") yeses.set(ctx.threadId, { ...yes, push: false });
}

function stepsIn(command: string) {
  const bare = command.replace(/\\\r?\n/g, "").replace(/['"\\]/g, "");
  return COMMANDS.filter(([, pattern]) => pattern.test(command) || pattern.test(bare)).map(([step]) => step);
}

async function consumeApproval(ctx: ToolContext & { lead: TaskLead }, tool: string, command: string, left: ReturnType<typeof leaves>): Promise<boolean> {
  const yes = yeses.get(ctx.threadId);
  if (!yes || left[yes.step] === "no" || (tool !== "bash" && tool !== "Run command")) return false;
  const approved = matchesApproval(ctx.lead.task, tool, command, yes);
  if (!approved) return false;
  await redeem(ctx, ctx.lead, yes, approved);
  return true;
}

function matchesApproval(task: string, tool: string, command: string, yes: Approval): GitStep | null {
  if (yes.combined) return tool === "bash" && command === yes.combined.command ? "push" : null;
  const lines = inTask(command, task);
  return lines && approvedStep(lines, yes);
}

/**
 * Refuse a forbidden step even if general command approval is off. A PR set to Allow isn't a yes to a push. Only an
 * explicit card grants a shortcut past ordinary command approval. A terminal can have changed directories and a preview
 * can start again later, so never spend a one-time approval there.
 */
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
    if (left[step] === "no") throw new Error(step === "commit" ? NO_COMMITS : NEVER[step]);
  }
  if (await consumeApproval({ ...ctx, lead: ctx.lead }, tool, command, left)) return "pass";
  for (const step of steps) {
    if (step !== "commit" && left[step] === "ask first") throw new Error(ASK_FIRST[step]);
  }
  return "ask";
}
