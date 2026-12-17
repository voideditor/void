import { z } from "zod";
import { moveTo } from "../../shared/kanban";
import type { GitAsk, GitPermissions, GitStep, Proposal, SkillId } from "../../shared/types";
import { git } from "../git";
import { branchPullRequests } from "../github";
import { gitPermissions } from "../gitPermissions";
import { emit } from "../ipc";
import { skillText } from "../skills";
import { baseOf, defaultBranchOf } from "../status";
import type { Store } from "../store";
import { tool, type TaskLead, type ToolContext } from "./context";

/**
 * A Swarm Manager's say over its task's work (docs/design.md, AI GitHub instructions): what the user lets it do with it
 * (user_git_permissions: commit, push, open its pull request and merge it, each of its own accord or asked first); a step it
 * proposes (propose_push, propose_create_pr, propose_merge_pr: a card over the input box, waited on), taken by itself once
 * the user says yes; and where its task is on the board (set_task_status). What it's told of these: agent/index.ts. Its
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
async function standing({ repo, task }: TaskLead, store: Store) {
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
  const since = await baseOf(task, base);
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

const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** Only a card the user accepted can authorize a command. One PR action can have one push before it. */
type Approval = { step: GitStep; at: Standing; pr: Proposal["pr"]; push: boolean };
const yeses = new Map<string, Approval>();
/** A chat's turn ended: what it was said yes to goes with it. */
export const turnOver = (threadId: string): void => void yeses.delete(threadId);

/** A step proposed: its card, and why it can't be taken now, if it can't (`no`). */
type Proposed = { step: GitStep; card: Omit<Proposal, "kind" | "step">; no: string | null };

/** The step proposed, as the user lets it be taken: not at all (`no`, why), of its own accord, or on the card's yes. */
async function propose(ctx: ToolContext & { lead: TaskLead }, toolCallId: string, at: Standing, { step, card, no }: Proposed) {
  const how = await skillText(SKILLS[step]);
  const left = leaves(await gitPermissions(ctx.lead.projectId))[step];
  if (no !== null || left === "no") return { approved: false, note: no ?? NEVER[step] };
  if (left === "yes") return { approved: true, note: YOURS, how };
  yeses.delete(ctx.threadId);
  const answer = await ctx.ask(toolCallId, { kind: "proposal", step, ...card });
  if (answer !== true || ctx.signal.aborted) return { approved: false, note: NOT_NOW };
  yeses.set(ctx.threadId, { step, at, pr: card.pr, push: true });
  return { approved: true, note: SAID_YES, how };
}

/** Why a step's never taken, as the user's instructions say. */
const NEVER: Record<GitStep, string> = {
  push: "The user's GitHub instructions say you don't commit this task's work, so there's nothing of yours to push.",
  create_pr: "The user's GitHub instructions say you don't make pull requests for this task's work.",
  merge_pr: "The user's GitHub instructions say you don't make pull requests for this task's work.",
};

/** Why the task's branch can't be pushed, if it can't: it's on none, there's no origin, or nothing's to be pushed. */
function cantPush(at: Standing): string | null {
  if (!at.branch) return "The task's worktree isn't on a branch.";
  if (!at.has_origin) return "This repository has no origin to push to.";
  return at.commits_not_pushed + at.uncommitted_files > 0 ? null : "There's nothing to push: origin has every commit of this branch, and nothing's uncommitted.";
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
    user_git_permissions: tool({
      description:
        "What the user lets you do with this task's work, as their GitHub instructions in this project's settings say now: commit it, push it, open its pull request and merge it, each yes (take it yourself, when it's due), ask first (propose it, then take it once they say yes) or no (never). And where the work stands: its branch, the branch its pull request goes into, its commits, files not committed, commits not pushed, its pull request, your agents' branches not merged into it yet.",
      inputSchema: z.object({}),
      execute: async () => {
        const permissions = await gitPermissions(lead.projectId);
        const steps = leaves(permissions);
        // The push URL is private. It can contain credentials.
        const { origin, ...work } = await here();
        return {
          steps,
          ...(!permissions.commits && { note: "Leave the work uncommitted for the user: bring your agents' work in without committing (git merge --squash, no commit)." }),
          ...(permissions.commits && !permissions.prs && { note: "This task's work ships by pushing its branch: no pull requests." }),
          work,
        };
      },
    }),
    propose_push: tool({
      description:
        "Propose pushing this task's branch, when it's ready to push and the user's GitHub instructions say to ask first (user_git_permissions). It shows them a card over their input box, Push or Not now, and waits for their answer. Once they say yes, push it yourself with git, then and there: it runs without asking them again. Not now: don't push, or propose it again, unless they ask or the work changes.",
      inputSchema: z.object({ summary: SUMMARY }),
      execute: async ({ summary }, { toolCallId }) => {
        const at = await here();
        const about = [plural(at.commits_not_pushed, "commit"), "not pushed", ...(at.uncommitted_files > 0 ? [`· ${plural(at.uncommitted_files, "file")} not committed`] : [])].join(" ");
        return { ...(await propose(ctx, toolCallId, at, { step: "push", card: { title: `Push ${at.branch ?? "this branch"}`, about, summary }, no: cantPush(at) })), branch: at.branch };
      },
    }),
    propose_create_pr: tool({
      description:
        "Propose opening this task's pull request, when its work is ready for one (its agents' work merged in, its project checks passing) and the user's GitHub instructions say to ask first (user_git_permissions). It shows them a card over their input box with the title and description you give, Create PR or Not now, and waits for their answer. Once they say yes, push the branch and open it yourself with gh, into the branch the result names, with that title and description. Not now: don't open it, or propose it again, unless they ask or the work changes.",
      inputSchema: z.object({ title: z.string().describe("The pull request's title"), description: z.string().describe("Its description, in Markdown, as you'll open it") }),
      execute: async ({ title, description }, { toolCallId }) => {
        const at = await here();
        const card = { title: `Create a PR into ${at.base ?? "the default branch"}`, about: `${at.branch ?? ""} · ${plural(at.commits, "commit")}`, summary: "", pr: { title, description } };
        return { ...(await propose(ctx, toolCallId, at, { step: "create_pr", card, no: cantOpen(at) })), into: at.base };
      },
    }),
    propose_merge_pr: tool({
      description:
        "Propose merging this task's open pull request, when it's ready to merge (its checks green) and the user's GitHub instructions say to ask first (user_git_permissions). It shows them a card over their input box, Merge PR or Not now, and waits for their answer. Once they say yes, merge it yourself with gh, then and there. Not now: don't merge it, or propose it again, unless they ask or the work changes.",
      inputSchema: z.object({ summary: SUMMARY }),
      execute: async ({ summary }, { toolCallId }) => {
        const at = await here();
        const pr = at.pull_request?.state === "open" ? at.pull_request : null;
        const card = { title: `Merge PR #${pr?.number ?? 0} into ${at.base ?? "the default branch"}`, about: at.branch ?? "", summary };
        return { ...(await propose(ctx, toolCallId, at, { step: "merge_pr", card, no: pr ? null : "This task's branch has no open pull request to merge." })), pull_request: pr };
      },
    }),
    set_task_status: tool({
      description:
        "Move this task on the user's board: done once everything asked in this chat is finished (shipped as they want it, nothing left open or waiting on them) and you're sure the project's PR reviewers would pass the work as it is; in_progress if there's more to do after all. Done, it's ready for them to archive; their next message moves it back to in progress by itself.",
      inputSchema: z.object({ status: z.enum(["in_progress", "done"]) }),
      execute: async ({ status }) => {
        await store.update(ctx.threadId, (t) => moveTo(t, status, Date.now()));
        emit("state:changed");
        return { status };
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
const AGENTS_DONT = "Pushing and pull requests are your Swarm Manager's: when your work's ready, say so in your report (or message_parent).";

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

/**
 * A card can stand in for command approval only for literal arguments in the task folder. Read quoted text intact
 * (including a multiline PR body) but never expand variables, follow redirects, or run other shell commands on its yes.
 * The optional push can be joined to the PR command with &&.
 */
function plainCommands(command: string): string[][] | null {
  const text = command.trim();
  const token = /[ \t]+|&&|'[^']*'|"[^"$`\\]*"|\\'|[\w./@:=,+%-]+/y;
  let words: string[] = [];
  const lines = [words];
  let word = "";
  let started = false;
  while (token.lastIndex < text.length) {
    const next = token.exec(text)?.[0];
    if (!next) return null;
    if (/^[ \t]/.test(next) || next === "&&") {
      if (started) words.push(word);
      word = "";
      started = false;
      if (next === "&&") {
        words = [];
        lines.push(words);
      }
    } else {
      started = true;
      if (next === "\\'") word += "'";
      else word += /^['"]/.test(next) ? next.slice(1, -1) : next;
    }
  }
  if (started) words.push(word);
  return lines;
}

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

const CREATE_FLAGS = new Map([["-B", "--base"], ["-H", "--head"], ["-t", "--title"], ["-b", "--body"]]);
function createFlags(args: string[]): Map<string, string> | null {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const [name = "", inline] = (args[i] ?? "").split(/=(.*)/s);
    const key = CREATE_FLAGS.get(name) ?? name;
    const value = inline ?? args[++i];
    if (!["--base", "--head", "--title", "--body"].includes(key) || flags.has(key) || value === undefined) return null;
    flags.set(key, value);
  }
  return flags;
}

function matchesCreate(args: string[], { at, pr }: Approval): boolean {
  const flags = createFlags(args);
  if (!flags || !pr || !at.branch) return false;
  return (flags.get("--base") ?? null) === at.base && (flags.get("--head") ?? at.branch) === at.branch && flags.get("--title") === pr.title && flags.get("--body") === pr.description;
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
  const lines = plainCommands(command);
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
async function stillMatches({ task, repo }: TaskLead, { step, at }: Approval): Promise<boolean> {
  const [branch, origin] = await Promise.all([branchOf(task), originOf(task)]);
  if (branch !== at.branch || origin !== at.origin) return false;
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
  if (!current) throw new Error("The branch, remote or pull request changed or couldn't be verified. Check user_git_permissions and propose again.");
  if (step === "push" && yes.step !== "push") yeses.set(ctx.threadId, { ...yes, push: false });
}

function stepsIn(command: string) {
  const bare = command.replace(/\\\r?\n/g, "").replace(/['"\\]/g, "");
  return COMMANDS.filter(([, pattern]) => pattern.test(command) || pattern.test(bare)).map(([step]) => step);
}

async function consumeApproval(ctx: ToolContext & { lead: TaskLead }, tool: string, command: string, left: ReturnType<typeof leaves>): Promise<boolean> {
  const yes = yeses.get(ctx.threadId);
  if (!yes || left[yes.step] === "no" || (tool !== "bash" && tool !== "Run command")) return false;
  const lines = inTask(command, ctx.lead.task);
  const approved = lines && approvedStep(lines, yes);
  if (!approved) return false;
  await redeem(ctx, ctx.lead, yes, approved);
  return true;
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
    if ((ctx.branch || ctx.background) && steps.some((s) => s !== "commit")) throw new Error(AGENTS_DONT);
    return "ask";
  }
  const left = leaves(await gitPermissions(ctx.lead.projectId));
  for (const step of steps) {
    if (left[step] === "no") throw new Error(step === "commit" ? NO_COMMITS : NEVER[step]);
  }
  if (await consumeApproval({ ...ctx, lead: ctx.lead }, tool, command, left)) return "pass";
  for (const step of steps) {
    if (step !== "commit" && left[step] === "ask first") throw new Error(ASK_FIRST[step]);
  }
  return "ask";
}
