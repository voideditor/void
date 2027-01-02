import { z } from "zod";
import { ASK_MS, askChecks, lookForReviews, watchChecks, type Answer, type Check, type CheckTarget, type Standing } from "../checks";
import * as data from "../data";
import { git } from "../git";
import { parsePullRequestUrl } from "../github";
import { repoOf } from "../gitHubRepos";
import { startWait, stopTaskById } from "../tasks";
import { timeLimited } from "../timeLimit";
import { tool, type WorktreeContext } from "./context";
import { report } from "./reports";

/**
 * CI for agents: how a pull request's, commit's or run's checks stand, and a message once they've finished (main/checks.ts asks
 * GitHub, once for every chat waiting). While they go, the chat has them as it has a command run in the background: in its
 * Background tab, read with check_background, stopped with stop_background or by the user, reported as they end.
 */

type Repo = { host: string; owner: string; repo: string };
/** What's waited on, and what it's called: "#12", "run 5156…", a branch, a commit. */
type Named = { name: string; target: CheckTarget };
/** One chat's wait, as it's kept for when the app next starts. */
type Wait = { threadId: string; toolCallId: string; named: Named[]; since: number };

const DAY_MS = 24 * 60 * 60_000;
/** A push this recent may not have reached all of GitHub: a pull request can still give the commit before it, long passed. */
const JUST_PUSHED_MS = 60_000;
/** Looks (five minutes of them) after which one with no checks is taken to have none; and those with no answer from GitHub, after which the chat's told so. */
const NONE_LOOKS = 10;
const FAILED_LOOKS = 20;
/** Failures a message lists. */
const LISTED = 10;

const waits = data.dataFile<Wait[]>("check-waits.json", () => []);
/** Each chat's waits going now, by task id. */
const going = new Map<string, { threadId: string; title: string }>();

const short = (commit: string) => commit.slice(0, 9);
const listed = (named: Named[]) => (named.length > 3 ? `${named.slice(0, 2).map((n) => n.name).join(", ")} and ${named.length - 2} more` : named.map((n) => n.name).join(", "));

/** What the agent named: a link, "#12", a run's id (longer than any pull request's number), a commit, or a branch as GitHub has it. */
function named(said: string, here: Repo | null): Named {
  const text = said.trim();
  const pr = parsePullRequestUrl(text);
  if (pr) return { name: `#${pr.number}`, target: { host: pr.host, owner: pr.owner, repo: pr.repo, pr: pr.number } };
  const [, host, owner, repo, kind, id] = /^https?:\/\/([^/\s]+)\/([\w.-]+)\/([\w.-]+)\/(actions\/runs|commit)\/([\da-f]+)/i.exec(text) ?? [];
  if (host && owner && repo && id) return kind === "commit" ? { name: short(id), target: { host, owner, repo, at: id } } : { name: `run ${id}`, target: { host, owner, repo, run: id } };
  if (!here) throw new Error("This project isn’t on GitHub, so give a link to the pull request, commit or run.");
  const number = /^#?(\d+)$/.exec(text)?.[1];
  if (number) return number.length < 9 ? { name: `#${number}`, target: { ...here, pr: Number(number) } } : { name: `run ${number}`, target: { ...here, run: number } };
  // Not HEAD, which there is the default branch, nor anything else only git here would know.
  if (!/^(?!HEAD$|@)[^\s~^:?*[\\]{1,250}$/.test(text)) throw new Error(`${text} isn’t a pull request, commit, branch or run. Leave targets out for the last commit pushed on this branch.`);
  return { name: /^[\da-f]{40}$/.test(text) ? short(text) : text, target: { ...here, at: text } };
}

/** This worktree's branch as it was last pushed, and whether that was just now. */
async function pushedHere(cwd: string): Promise<{ branch: string; justNow: boolean } | null> {
  const branch = (await git(cwd, "symbolic-ref", "--quiet", "--short", "HEAD").catch(() => "")).trim();
  const ref = `refs/remotes/origin/${branch}`;
  if (!branch || !(await git(cwd, "rev-parse", "--verify", "--quiet", ref).catch(() => ""))) return null;
  // One that came with a clone has no log: it was pushed long ago.
  const last = await git(cwd, "reflog", "show", "-1", "--date=unix", "--format=%gd", ref).catch(() => "");
  const at = Number(/@\{(\d+)\}/.exec(last)?.[1] ?? 0) * 1000;
  return { branch, justNow: Date.now() - at < JUST_PUSHED_MS };
}

async function wanted(cwd: string, targets: string[] | undefined) {
  // None, asked again: a project can be put on GitHub at any time.
  const [found, pushed] = await Promise.all([repoOf(cwd).then((repo) => repo ?? repoOf(cwd, true)), pushedHere(cwd)]);
  const [host, owner, repo] = found?.split("/") ?? [];
  const here = host && owner && repo ? { host, owner, repo } : null;
  if (targets?.length) return { all: targets.map((t) => named(t, here)), justPushed: pushed?.justNow ?? false };
  if (!here) throw new Error("This project isn’t on GitHub, so there are no checks of its to look at.");
  if (!pushed) throw new Error("Nothing on this branch has been pushed, so it has no checks yet. Push it first, or say which pull request, commit or run to look at.");
  return { all: [{ name: pushed.branch, target: { ...here, at: `refs/heads/${pushed.branch}` } }], justPushed: pushed.justNow };
}

/** "17 passed, 1 passed with a warning, 1 failed, 2 still going". */
function counted(checks: Check[]): string {
  const words = { passed: "passed", warned: "passed with a warning", failed: "failed", skipped: "skipped", going: "still going" } as const;
  const some = (["passed", "warned", "failed", "skipped", "going"] as const).flatMap((state) => {
    const n = checks.filter((c) => c.state === state).length;
    return n > 0 ? [`${n} ${words[state]}`] : [];
  });
  return some.join(", ") || "none have started yet";
}

const more = (all: Check[]) => (all.length > LISTED ? [`- and ${all.length - LISTED} more`] : []);
/** What one says of itself, then where the rest is, on its one line (the chat's Markdown joins two): a PR bot's comment, or its page. */
function told(c: Check): string {
  const said = c.said ? `: ${/[.!?…]$/.test(c.said) ? c.said : `${c.said}.`}` : ".";
  return `- ${c.name} ${c.how}${said}${c.url ? ` [${c.bot ? "Its comment" : "Its page"}](${c.url})` : ""}`;
}

/** Each check that failed, and how to read its log: one request, whatever its name (gh run view --log prints nothing for a job with a slash in its). */
function failures({ target }: Named, { checks }: Standing): string[] {
  const failed = checks.filter((c) => c.state === "failed");
  const lines = failed.slice(0, LISTED).map((c) => {
    if (c.job === null) return told(c);
    const log = `\n  Its log: \`gh api ${target.host === "github.com" ? "" : `--hostname ${target.host} `}repos/${target.owner}/${target.repo}/actions/jobs/${c.job}/logs\``;
    return `- ${c.name} ${c.how}${c.url ? `: ${c.url}` : ""}${log}`;
  });
  return [...lines, ...more(failed)];
}

/**
 * Each PR bot that passed with a warning, what it warned of, and what to do: a warning blocks nothing, so it's the user's to weigh, never a
 * fix of the agent's (the user's call, Dec 31: "fix failures, but report a warning to the user instead of changing code for it").
 */
const WARNINGS_NOTE = "A warning isn't a failure: tell the user about it instead of changing code for it.";
function warnings({ checks }: Standing): string[] {
  const warned = checks.filter((c) => c.state === "warned");
  return warned.length > 0 ? [...warned.slice(0, LISTED).map(told), ...more(warned), WARNINGS_NOTE] : [];
}

/** The other PR bots done: one that passed can have notes all the same, and one canceled reviewed nothing. */
const passes = ({ checks }: Standing) => checks.filter((c) => c.bot && (c.state === "passed" || c.state === "skipped")).slice(0, LISTED).map(told);

const isStanding = (a: Answer | undefined): a is Standing => !!a && !(a instanceof Error);

/** Where they all stand, each on its commit, with what failed. */
function standing(all: Named[], answers: Answer[]): string {
  return all.map((n, i) => {
    const s = answers[i];
    if (!isStanding(s)) return `${n.name}: GitHub doesn’t have it`;
    return [`${n.name}, commit ${short(s.commit)}: ${counted(s.checks)}`, ...failures(n, s), ...warnings(s), ...passes(s)].join("\n");
  }).join("\n\n");
}

const checksIn = (answers: Answer[]) => answers.flatMap((a) => (isStanding(a) ? a.checks : []));
const anyFailed = (answers: Answer[]) => checksIn(answers).some((c) => c.state === "failed");

/** Follows one chat's wait to its end: what each look found (checks.ts), and what the chat's told, if it's over. */
function follow({ named: all, since }: Wait) {
  let looks = 0;
  let unanswered = 0;
  /** The commits whose checks had all finished at the last look. */
  let finished = "";
  const title = `Checks on ${listed(all)}`;
  return (answers: Answer[]): { line: string; body: string; ok: boolean } | null => {
    const why = answers.find((a) => a instanceof Error);
    if (why) return ++unanswered < FAILED_LOOKS ? null : { line: `${title} couldn’t be read`, body: `${why.message}\n\nVoid has stopped waiting for them.`, ok: false };
    unanswered = 0;
    looks++;
    const now = answers.filter(isStanding).filter((s) => s.checks.length > 0);
    const commits = now.map((s) => s.commit).join();
    const done = now.every((s) => s.done) && (now.length === all.length || looks >= NONE_LOOKS);
    const over = done && (finished === commits || now.every((s) => s.settled));
    finished = done ? commits : "";
    const body = standing(all, answers);
    if (over && now.length === 0) return { line: `${title} haven’t started`, body: `${body}\n\nThere may be none. Void has stopped waiting for them.`, ok: false };
    if (over) return { line: `${title} finished: ${counted(checksIn(answers))}`, body, ok: !anyFailed(answers) };
    return Date.now() - since < DAY_MS ? null : { line: `${title} are still going after a day`, body: `${body}\n\nVoid has stopped waiting for them.`, ok: false };
  };
}

const forget = (wait: Wait) => void waits.change((all) => all.filter((w) => w.toolCallId !== wait.toolCallId)).catch((err: unknown) => console.error("Couldn't note a wait on CI as over:", err));

/** Waits on them for the chat, in place of an earlier wait of its on the same: its id, as a background command's. */
function begin(wait: Wait, first: Answer[] | null): string {
  const { threadId, toolCallId, named: all } = wait;
  const title = `checks on ${listed(all)}`;
  for (const [id, w] of going) if (w.threadId === threadId && w.title === title) stopTaskById(id);
  const next = follow(wait);
  const leave = watchChecks(all.map((n) => n.target), (answers) => {
    const over = next(answers);
    // Its last words are the report's: an agent waiting on check_background has them there, and no report after.
    if (over) task.say(`${over.line}\n\n${over.body}`);
    else if (!answers.some((a) => a instanceof Error)) task.say(standing(all, answers));
    if (!over) return;
    ended();
    task.end(over.ok ? 0 : 1);
    void report(threadId, task.id, Date.now(), `[agent report] ${over.line}\n\n${over.body}`).catch((err: unknown) => console.error("CI's report failed:", err));
  });
  const ended = () => {
    leave();
    going.delete(task.id);
    forget(wait);
  };
  const task = startWait(title, { threadId, toolCallId, stopped: ended });
  if (first) task.say(standing(all, first));
  going.set(task.id, { threadId, title });
  void waits.change((saved) => [...saved.filter((w) => w.toolCallId !== toolCallId), wait]).catch((err: unknown) => console.error("Couldn't note a wait on CI:", err));
  return task.id;
}

let wentOn = false;
/** The waits the app last quit with, gone on with once its window's drawn: CI went on without it. */
export async function goOnWaiting(): Promise<void> {
  if (wentOn) return;
  wentOn = true;
  for (const wait of await waits.read()) {
    if (await data.store.has(wait.threadId)) begin(wait, null);
    else forget(wait);
  }
}

/** What was just pushed or opened in the chat's project found: whether it was in time. */
async function newReviews(threadId: string): Promise<boolean> {
  const project = (await data.store.thread(threadId))?.projectId;
  return project ? lookForReviews(project) : true;
}

export function checkTools(ctx: WorktreeContext) {
  return {
    watch_checks: tool({
      description:
        "See how CI and the project's PR bots are doing on a pull request, commit, branch or workflow run, and get told when they finish. You get back how its checks stand right now. If any are still going, carry on or end your turn: when they've all finished you'll get a message that starts with [agent report], with the ones that failed, how to read their logs, and what each PR bot found. Until then, check_background shows how they stand and stop_background stops waiting.\n\n" +
        "A PR bot can pass, fail, or pass with a warning. Fix what fails. A warning isn't a failure and doesn't block the merge: tell the user what it says instead of changing code for it.\n\n" +
        "Use this whenever you're waiting on CI or PR bots, instead of gh run watch, gh pr checks --watch or a loop of your own. Void asks GitHub once for every chat that's waiting, while those loops use up an hourly limit that all of the user's agents share.",
      inputSchema: z.object({
        targets: z.array(z.string().trim().min(1)).max(20).optional().describe('What to look at: pull requests (like "12", or a link), commits, branches, or workflow runs (their id or link). Several are reported together, once they\'ve all finished. Leave this out for the last commit you pushed on this branch.'),
      }),
      // Never long, whatever hangs, git or GitHub: twice what GitHub has to answer.
      execute: ({ targets }, { toolCallId }) => timeLimited(2 * ASK_MS, "That took too long. Try again in a minute.", async (signal) => {
        // One just pushed or opened is found now, not in a minute; still looking, nothing's said to be over yet.
        const [{ all, justPushed }, looked] = await Promise.all([wanted(ctx.cwd, targets), newReviews(ctx.threadId)]);
        const answers = await askChecks(all.map((n) => n.target));
        const failed = answers.find((a) => a instanceof Error);
        if (failed) throw failed;
        const gone = all.filter((_, i) => answers[i] === null);
        if (gone.length > 0 && !justPushed) throw new Error(`GitHub doesn’t have ${listed(gone)}, or you can’t see it.`);
        // Stopped, or given up on, as GitHub answered: nothing's waited on for a call that's over.
        signal.throwIfAborted();
        const now = standing(all, answers);
        if (looked && !justPushed && answers.every((a) => isStanding(a) && a.settled)) return { finished: true, passed: !anyFailed(answers), report: now };
        const id = begin({ threadId: ctx.threadId, toolCallId, named: all, since: Date.now() }, answers);
        return { id, finished: false, report: now, note: "You'll get a message when they've all finished, so carry on, or end your turn. check_background shows how they stand meanwhile; stop_background stops waiting." };
      }, ctx.signal),
    }),
  };
}
