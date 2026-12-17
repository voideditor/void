import { z } from "zod";
import { moveTo } from "../../shared/kanban";
import type { GitAsk, GitPermissions, GitStep, Proposal, SkillId } from "../../shared/types";
import { git } from "../git";
import { repoPullRequests } from "../github";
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
const SAID_YES = "The user said yes: take the step now, yourself, as `how` says; its commands run without asking them again this turn.";
const YOURS = "The user lets you take this step without asking: take it now, as `how` says.";

/** Where the task's work stands: its branch, the branch its pull request goes into, what's not committed or pushed, its pull request, its agents' branches not merged in. */
async function standing({ repo, task }: TaskLead, store: Store) {
  const read = (cwd: string, ...args: string[]) => git(cwd, ...args).then((out) => out.trim(), () => "");
  const [branch, base, status, unpushed, origin, layout] = await Promise.all([
    read(task, "symbolic-ref", "--short", "HEAD"),
    defaultBranchOf(repo),
    read(task, "status", "--porcelain"),
    read(task, "rev-list", "--count", "HEAD", "--not", "--remotes"),
    read(repo, "remote", "get-url", "origin"),
    store.layout(),
  ]);
  const since = await baseOf(task, base);
  const [commits, prs] = await Promise.all([since ? read(task, "rev-list", "--count", `${since}..HEAD`) : Promise.resolve("0"), branch ? repoPullRequests(repo) : Promise.resolve([])]);
  const pr = prs.find((p) => p.headRefName === branch);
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
    has_origin: origin !== "",
    commits: Number(commits) || 0,
    uncommitted_files: status.split("\n").filter(Boolean).length,
    commits_not_pushed: Number(unpushed) || 0,
    pull_request: pr ? { number: pr.number, url: pr.url, state: pr.state.toLowerCase() } : null,
    agents_not_merged: agents.filter((a) => a.commits_not_merged > 0),
  };
}
type Standing = Awaited<ReturnType<typeof standing>>;

const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** Each chat's steps the user's said yes to this turn (a proposal's card): their commands run without asking again (gate). */
const yeses = new Map<string, Set<GitStep>>();
/** A chat's turn ended: what it was said yes to goes with it. */
export const turnOver = (threadId: string): void => void yeses.delete(threadId);

/** A step proposed: its card, and why it can't be taken now, if it can't (`no`). */
type Proposed = { step: GitStep; card: Omit<Proposal, "kind" | "step">; no: string | null };

/** The step proposed, as the user lets it be taken: not at all (`no`, why), of its own accord, or on the card's yes. */
async function propose(ctx: ToolContext & { lead: TaskLead }, toolCallId: string, { step, card, no }: Proposed) {
  const how = await skillText(SKILLS[step]);
  const left = leaves(await gitPermissions(ctx.lead.projectId))[step];
  if (no !== null || left === "no") return { approved: false, note: no ?? NEVER[step] };
  if (left === "yes") return { approved: true, note: YOURS, how };
  const answer = await ctx.ask(toolCallId, { kind: "proposal", step, ...card });
  if (answer !== true) return { approved: false, note: NOT_NOW };
  yeses.set(ctx.threadId, new Set([...(yeses.get(ctx.threadId) ?? []), step]));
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
        return {
          steps,
          ...(!permissions.commits && { note: "Leave the work uncommitted for the user: bring your agents' work in without committing (git merge --squash, no commit)." }),
          ...(permissions.commits && !permissions.prs && { note: "This task's work ships by pushing its branch: no pull requests." }),
          work: await here(),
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
        return { ...(await propose(ctx, toolCallId, { step: "push", card: { title: `Push ${at.branch ?? "this branch"}`, about, summary }, no: cantPush(at) })), branch: at.branch };
      },
    }),
    propose_create_pr: tool({
      description:
        "Propose opening this task's pull request, when its work is ready for one (its agents' work merged in, its reviewers passing) and the user's GitHub instructions say to ask first (user_git_permissions). It shows them a card over their input box with the title and description you give, Create PR or Not now, and waits for their answer. Once they say yes, push the branch and open it yourself with gh, into the branch the result names, with that title and description. Not now: don't open it, or propose it again, unless they ask or the work changes.",
      inputSchema: z.object({ title: z.string().describe("The pull request's title"), description: z.string().describe("Its description, in Markdown, as you'll open it") }),
      execute: async ({ title, description }, { toolCallId }) => {
        const at = await here();
        const card = { title: `Create a PR into ${at.base ?? "the default branch"}`, about: `${at.branch ?? ""} · ${plural(at.commits, "commit")}`, summary: "", pr: { title, description } };
        return { ...(await propose(ctx, toolCallId, { step: "create_pr", card, no: cantOpen(at) })), into: at.base };
      },
    }),
    propose_merge_pr: tool({
      description:
        "Propose merging this task's open pull request, when it's ready to merge (its reviewers passing, its checks green) and the user's GitHub instructions say to ask first (user_git_permissions). It shows them a card over their input box, Merge PR or Not now, and waits for their answer. Once they say yes, merge it yourself with gh, then and there. Not now: don't merge it, or propose it again, unless they ask or the work changes.",
      inputSchema: z.object({ summary: SUMMARY }),
      execute: async ({ summary }, { toolCallId }) => {
        const at = await here();
        const pr = at.pull_request?.state === "open" ? at.pull_request : null;
        const card = { title: `Merge PR #${pr?.number ?? 0} into ${at.base ?? "the default branch"}`, about: at.branch ?? "", summary };
        return { ...(await propose(ctx, toolCallId, { step: "merge_pr", card, no: pr ? null : "This task's branch has no open pull request to merge." })), pull_request: pr };
      },
    }),
    set_task_status: tool({
      description:
        "Move this task on the user's board: done once everything asked in this chat is finished (shipped as they want it, nothing left open or waiting on them) and you're sure every reviewer would pass the work as it is (run those whose checks your changes could touch; skip one only when your changes can't affect what it checks); in_progress if there's more to do after all. Done, it's ready for them to archive; their next message moves it back to in progress by itself.",
      inputSchema: z.object({ status: z.enum(["in_progress", "done"]) }),
      execute: async ({ status }) => {
        await store.update(ctx.threadId, (t) => moveTo(t, status, Date.now()));
        emit("state:changed");
        return { status };
      },
    }),
  };
}

/** A step's commands: committing, pushing, opening a pull request, merging one. A git option's value may be quoted. */
const GIT = String.raw`\bgit(?:\s+(?:-[cC]\s+(?:"[^"]*"|'[^']*'|\S+)|--?[\w.-]+(?:=\S+)?))*\s+`;
const COMMANDS: [GitStep | "commit", RegExp][] = [
  ["commit", new RegExp(`${GIT}commit(?![\\w-])`)],
  ["push", new RegExp(`${GIT}push(?![\\w-])`)],
  ["create_pr", /\bgh\s+pr\s+create(?![\w-])/],
  ["merge_pr", /\bgh\s+pr\s+merge(?![\w-])/],
];

/**
 * A command line of nothing but those, and staging, reading the branch or moving into it: what a yes lets run unasked. Read
 * with what's quoted taken out (nothing in single quotes runs, nor in double quotes with no $ or backtick in them): then no
 * pipe, redirect, substitution or subshell, each part one of those.
 */
const PLAIN = new RegExp(String.raw`^(?:cd\s+\S+|${GIT}(?:add|status|log|diff|fetch|commit|push)\b.*|gh\s+pr\s+(?:create|merge|view|checks)\b.*)$`, "s");
const unquoted = (command: string): string => command.replace(/'[^']*'/g, "''").replace(/"[^"$`\\]*"/g, '""');
function onlySteps(command: string): boolean {
  const bare = unquoted(command);
  return !/[|<>`$()\\]/.test(bare) && bare.split(/&&|;|\n/).every((part) => !part.trim() || PLAIN.test(part.trim()));
}

const ASK_FIRST: Record<GitStep, string> = {
  push: "The user's GitHub instructions say to ask before you push: propose it first (propose_push), and push once they say yes.",
  create_pr: "The user's GitHub instructions say to ask before you open a pull request: propose it first (propose_create_pr), and open it once they say yes.",
  merge_pr: "The user's GitHub instructions say to ask before you merge a pull request: propose it first (propose_merge_pr), and merge it once they say yes.",
};
const NO_COMMITS = "The user's GitHub instructions say you don't commit this task's work: leave it uncommitted (bring your agents' work in with git merge --squash, without committing).";
const AGENTS_DONT = "Pushing and pull requests are your Swarm Manager's: when your work's ready, say so in your report (or message_parent).";

/** One step's command, as the user lets it run: refused (why), run unasked (said yes to), or asked as any command is. */
type Verdict = { refused: string } | "pass" | "ask";

function verdict(step: GitStep | "commit", left: Record<"commit" | GitStep, Leave>, said: ReadonlySet<GitStep>): Verdict {
  if (step === "commit") {
    if (left.commit === "no") return { refused: NO_COMMITS };
    return said.size > 0 ? "pass" : "ask";
  }
  if (left[step] === "no") return { refused: NEVER[step] };
  // A yes to opening or merging a pull request takes the pushes it needs too, as a pull request step taken of its own accord does.
  if (said.has(step) || (step === "push" && said.size > 0)) return "pass";
  if (left[step] === "yes" || (step === "push" && (left.create_pr === "yes" || left.merge_pr === "yes"))) return "ask";
  return { refused: ASK_FIRST[step] };
}

/**
 * A command a task's chat runs (`tool`, the app's bash or a coding agent's own shell), held to the user's GitHub instructions:
 * a Swarm Manager's step they want asked first, refused (why: an Error) till they've said yes to it on its card, then run
 * without asking again ("pass", if the line's nothing but such steps); a step they never let it take, refused; an agent's push
 * or pull request, refused (its Swarm Manager ships). Anything else is asked as any command is ("ask").
 */
export async function gate(ctx: ToolContext, tool: string, command: string): Promise<"pass" | "ask"> {
  if (tool !== "bash" && tool !== "Run command") return "ask";
  const steps = COMMANDS.filter(([, pattern]) => pattern.test(command)).map(([step]) => step);
  if (steps.length === 0) return "ask";
  if (!ctx.lead) {
    if (ctx.branch && steps.some((s) => s !== "commit")) throw new Error(AGENTS_DONT);
    return "ask";
  }
  const left = leaves(await gitPermissions(ctx.lead.projectId));
  const verdicts = steps.map((step) => verdict(step, left, yeses.get(ctx.threadId) ?? new Set()));
  const refused = verdicts.find((v) => typeof v === "object");
  if (refused) throw new Error(refused.refused);
  return verdicts.every((v) => v === "pass") && onlySteps(command) ? "pass" : "ask";
}
