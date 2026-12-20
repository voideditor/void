import type { GitAsk, GitPermissions, GitStep } from "../../shared/types";
import { pullRequestChecks } from "../github";
import { gitPermissions } from "../gitPermissions";
import type { Store } from "../store";
import { commitCommand, quote } from "./commit";
import type { TaskLead, ToolContext } from "./context";
import { createFlags, creditedBody, plainCommands, previewBody } from "./gitCommands";
import { cancelMerge, watchMerge } from "./mergeWatch";
import { branchOf, cantOpen, headOf, mergeTarget, originOf, standing, validDestination, type Standing } from "./shippingState";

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

function stepsIn(command: string) {
  const bare = command.replace(/\\\r?\n/g, "").replace(/['"\\]/g, "");
  return COMMANDS.filter(([, pattern]) => pattern.test(command) || pattern.test(bare)).map(([step]) => step);
}

/** Keep other command surfaces on the same policy. Only bash runs an exact command here, in the task folder. */
export function checkCommand(ctx: ToolContext, tool: string, command: string): void {
  if (!SHELL_TOOLS.has(tool)) return;
  const steps = stepsIn(command);
  if (!steps.length) return;
  if (ctx.lead) throw new Error("Use Void's bash tool for each Git step separately in the task folder.");
  if ((ctx.branch || ctx.background || ctx.review) && steps.some((s) => s !== "commit")) throw new Error(AGENTS_DONT);
}

const ACTION = { commit: "Commit", push: "Push", create_pr: "Create PR", merge_pr: "Merge PR" };
function permission(p: GitPermissions, step: GitStep): GitAsk {
  if (!p.commits) throw new Error("The project's GitHub instructions say to leave this work uncommitted.");
  if (step === "commit" || step === "push") return p[step];
  if (!p.prs) throw new Error("Pull requests are disabled for this project.");
  return step === "create_pr" ? p.create : p.merge;
}

type Paused = { ran: false; note: string; answers?: Record<string, string>; skipped?: boolean; watching?: boolean };

/** Text is a reply to the agent, even when it matches the positive option exactly. */
async function ask(ctx: ToolContext, id: string, step: GitStep, question: string): Promise<Paused | null> {
  const label = ACTION[step];
  const answer = await ctx.ask(id, {
    kind: "questions",
    layout: "actions",
    confirm: step === "create_pr" || step === "merge_pr" ? step : true,
    questions: [{ header: label, question, options: [{ label }, { label: "Not now" }] }],
  });
  if (answer === true) return null;
  if (answer === null) return { ran: false, skipped: true, note: "The user skipped this command. Stop here." };
  const text = typeof answer === "object" ? Object.values(answer).join("\n") : "Not now";
  return { ran: false, answers: { [question]: text }, note: "The command did not run. Respect the user's reply and do not repeat the request." };
}

type Checked = { command: string; question: string };
const PUSH_FLAGS = new Set(["--set-upstream", "-u", "-q", "--quiet", "--verbose", "-v", "--progress"]);
function pushTarget(branch: string, args: string[]) {
  const [remote, ref, ...rest] = args.filter((arg) => !PUSH_FLAGS.has(arg));
  const [source, target, ...extra] = ref?.split(":") ?? [];
  if (remote !== "origin" || rest.length || extra.length || !(source === "HEAD" || source === branch || source === `refs/heads/${branch}`)) {
    throw new Error("Push the current branch only. Use git push -u origin HEAD or git push origin HEAD:refs/heads/<destination>.");
  }
  const destination = target?.replace(/^refs\/heads\//, "") ?? branch;
  return { destination, target };
}

async function push(task: string, branch: string, args: string[]): Promise<Checked> {
  const { destination, target } = pushTarget(branch, args);
  if (!(await validDestination(task, destination))) throw new Error("Choose a single valid destination branch on origin.");
  const upstream = args.includes("-u") || args.includes("--set-upstream");
  if (upstream && branch !== destination) throw new Error("Omit -u when pushing to a different branch.");
  // A full destination ref can't resolve to a tag. Leave the upstream alone for a different branch.
  const into = branch === destination && !target ? "HEAD" : quote(`HEAD:refs/heads/${destination}`);
  return { command: `git push ${upstream ? "-u " : ""}origin ${into}`, question: `Should I push ${branch} to origin/${destination}?` };
}

function create(at: Standing, args: string[]): Checked {
  const reason = cantOpen(at);
  if (reason) throw new Error(reason);
  const flags = createFlags(args)?.flags;
  const title = flags?.get("--title");
  const body = flags?.get("--body");
  if (!at.base || !title?.trim() || body === undefined || flags?.get("--base") !== at.base || flags.get("--head") !== at.branch) {
    throw new Error(`Use gh pr create --base ${at.base} --head ${at.branch} --title '...' --body '...'.`);
  }
  if (/[\p{Bidi_Control}\r\n]/u.test(title) || /[\p{Bidi_Control}\r]/u.test(body)) throw new Error("Use a plain title and a Markdown body.");
  return {
    question: `Should I open “${title}” from ${at.branch} into ${at.base}?\n\n${previewBody(body)}`.trim(),
    command: `gh pr create --base ${quote(at.base)} --head ${quote(at.branch)} --title ${quote(title)} --body ${quote(creditedBody(body))}`,
  };
}

const METHODS = new Set(["--merge", "-m", "--squash", "-s", "--rebase", "-r"]);
async function merge(threadId: string, lead: TaskLead, at: Standing, args: string[]): Promise<Checked | Paused> {
  const pr = mergeTarget(at);
  if (!pr) throw new Error("Merge requires an open, non-draft PR for the pushed, integrated task branch.");
  const [target, method, flag, head] = args;
  if (args.length !== 4 || (target !== String(pr.number) && target !== pr.url) || !method || !METHODS.has(method) || flag !== "--match-head-commit" || head !== pr.head) {
    throw new Error(`Use gh pr merge ${pr.number} --squash --match-head-commit ${pr.head} for this PR. Follow the project's merge method.`);
  }
  await cancelMerge(threadId);
  const checks = await pullRequestChecks(lead.task, pr);
  if (checks === "changed") throw new Error("The pull request or its head changed. Review it again.");
  if (checks !== "ready") {
    await watchMerge(threadId, lead, pr);
    return { ran: false, watching: true, note: `Checks are ${checks}. Void is watching PR #${pr.number} for up to 24 hours. Report the status and finish without polling.` };
  }
  return {
    question: `All checks passed. Should I merge PR #${pr.number} into ${pr.base} at ${head.slice(0, 8)}?`,
    command: `gh pr merge ${pr.number} ${method} --match-head-commit ${head}`,
  };
}

type Operation = { step: GitStep; args: string[] };

/** Match the actual subcommand. A PR description or commit message may mention other Git commands. */
function operation(command: string): Operation {
  const lines = plainCommands(command);
  const words = lines?.[0]?.words;
  if (!words || lines.length !== 1) throw new Error("Run each Git step separately, with literal arguments.");
  const [program, action, verb] = words;
  if (program === "git" && (action === "commit" || action === "push")) return { step: action, args: words.slice(2) };
  if (program === "gh" && action === "pr" && (verb === "create" || verb === "merge")) return { step: verb === "create" ? "create_pr" : "merge_pr", args: words.slice(3) };
  throw new Error("Use a single git or gh command in this task's folder without wrappers.");
}

/** Build just the requested command from literal arguments, bound to the state the question is about. */
async function prepare(threadId: string, lead: TaskLead, store: Store, { step, args }: Operation) {
  const { task } = lead;
  const [branch, head, origin] = await Promise.all([branchOf(task), headOf(task), originOf(task)]);
  if (!branch || !head) throw new Error("The task needs a branch and a commit.");
  const ref = { branch, head, origin };
  if (step === "commit") {
    const { message, files, command, versions } = await commitCommand(task, args);
    return { ...ref, command, versions, question: `Should I commit “${message}” to ${branch}?\n\n${files.join("\n")}` };
  }
  if (!origin || origin.includes("\n")) throw new Error("This step requires a single origin.");
  if (step === "push") return { ...ref, ...await push(task, branch, args) };
  const at = await standing(lead, store, branch, head);
  const action = step === "create_pr" ? create(at, args) : await merge(threadId, lead, at, args);
  return "ran" in action ? action : { ...ref, pr: at.pull_request?.url, ...action };
}

/** A command owns its own answer. Nothing is stored for a later command or another concurrent call to consume. */
export async function checkedGitCommand(ctx: ToolContext, store: Store, id: string, command: string): Promise<string | Paused | null> {
  const { lead } = ctx;
  if (!lead || !stepsIn(command).length) return null;
  if (ctx.cwd !== lead.task) throw new Error("Run Git commands in the task folder.");
  const request = operation(command);
  const policy = async () => permission(await gitPermissions(lead.projectId, lead.teamId), request.step);
  const how = await policy();
  const checked = await prepare(ctx.threadId, lead, store, request);
  ctx.signal.throwIfAborted();
  if ("ran" in checked) return checked;
  if (how === "ask") {
    const reply = await ask(ctx, id, request.step, checked.question);
    ctx.signal.throwIfAborted();
    if (reply) return reply;
    const current = await prepare(ctx.threadId, lead, store, request);
    if ("ran" in current) return current;
    if (JSON.stringify(current) !== JSON.stringify(checked)) throw new Error("The files, branch, remote or PR changed. Review the change again.");
  }
  if ((await policy()) !== how) throw new Error("The project's GitHub instructions changed. Review this step again.");
  ctx.signal.throwIfAborted();
  return checked.command;
}
