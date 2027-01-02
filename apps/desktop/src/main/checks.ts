import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { WARNING } from "../shared/reviewRuns";
import { askGitHub } from "./github";

/**
 * How CI stands on pull requests, commits and workflow runs, and being told as it finishes (agent/checks.ts's watch_checks).
 *
 * What every chat waits on is asked for together, in one look every 30 s: ten chats waiting cost GitHub's hourly limit, which
 * all the user's agents share, what one does (Dec 24: loops of `gh run view` spent it, and no pull request would open).
 *
 * Nothing waits in line for a look. A chat's own question is a request of its own, with ASK_MS to answer; past that, what it
 * waits on comes as a message. A look has ASK_MS too, whatever hangs, and the next is set only once it's over, so a stuck one
 * holds up no chat, no other repository's answer and no look after it (Dec 22: one project's stuck git held up every chat).
 *
 * No answer's kept to give again, so none is ever out of date: a question goes to GitHub as it's asked, and a look's answers
 * are for the commit it found. A push is another commit, with checks of its own; a job run again is going again.
 */

const CHECKING = process.argv.includes("--mock-ai");
const EVERY_MS = (CHECKING && Number(process.env.VOID_CHECKS_EVERY_MS)) || 30_000;
/** How long GitHub has to answer, a question's or a look's. */
export const ASK_MS = (CHECKING && Number(process.env.VOID_CHECKS_ASK_MS)) || 15_000;
/** The longest between looks, while GitHub answers none of what's asked (offline, its limit spent). */
const SLOWEST_MS = Math.max(EVERY_MS, 5 * 60_000);
/** Finished this long, checks are finished: a push's workflows don't all appear at the same moment. */
const SETTLED_MS = (CHECKING && Number(process.env.VOID_CHECKS_SETTLED_MS)) || 20_000;
/** How many are asked for in one request: 20 commits with 600 checks took GitHub 2 s, and 10 of its 5,000 points an hour. */
const TOGETHER = 20;

/** A pull request (its newest commit), a workflow run, or `at` a commit or branch. */
export type CheckTarget = { host: string; owner: string; repo: string } & ({ pr: number } | { run: string } | { at: string });

export interface Check {
  name: string;
  /** warned: a PR bot's pass with a warning, which blocks nothing (the user's call, Dec 31). */
  state: "going" | "passed" | "warned" | "skipped" | "failed";
  /** How it failed: "failed", "was cancelled", "timed out"… */
  how: string;
  url: string | null;
  /** A GitHub Actions job's id, which its log is read by. */
  job: number | null;
  /** What it says of itself in a line (a PR bot's, what it found); a job says nothing, its log has it. */
  said: string | null;
  /** A PR bot's. */
  bot?: boolean;
}

/** Where a target's checks stand. `done`: none's going. `settled`: and none has been for SETTLED_MS. */
export interface Standing {
  commit: string;
  checks: Check[];
  done: boolean;
  settled: boolean;
}

const SUITE = `fragment S on CheckSuite {
  status conclusion updatedAt workflowRun { url workflow { name } }
  checkRuns(first: 100, filterBy: { checkType: LATEST }) { nodes { databaseId name status conclusion detailsUrl title } }
}`;
// By check suites, not the commit's statusCheckRollup: that leaves out runs started by hand (workflow_dispatch).
const COMMIT = `fragment C on Commit { oid checkSuites(last: 50) { nodes { ...S } } status { contexts { context state targetUrl createdAt description } } }`;

const Run = z.object({ databaseId: z.number().nullable(), name: z.string(), status: z.string(), conclusion: z.string().nullable(), detailsUrl: z.string().nullable(), title: z.string().nullish() });
const Suite = z.object({
  status: z.string(),
  conclusion: z.string().nullable(),
  updatedAt: z.string(),
  workflowRun: z.object({ url: z.string(), workflow: z.object({ name: z.string() }) }).nullable(),
  checkRuns: z.object({ nodes: z.array(Run) }).nullable(),
});
const Commit = z.object({
  oid: z.string(),
  checkSuites: z.object({ nodes: z.array(Suite) }).nullable(),
  status: z.object({ contexts: z.array(z.object({ context: z.string(), state: z.string(), targetUrl: z.string().nullable(), createdAt: z.string(), description: z.string().nullish() })) }).nullable(),
});
type CommitChecks = z.infer<typeof Commit>;
const Answered = z.union([
  z.object({ pullRequest: z.object({ commits: z.object({ nodes: z.array(z.object({ commit: Commit })) }) }) }).transform((a) => a.pullRequest.commits.nodes[0]?.commit ?? null),
  z.object({ object: Commit }).transform((a) => a.object),
  z.object({ checkSuite: Suite.extend({ commit: z.object({ oid: z.string() }) }) }).transform(({ checkSuite }): CommitChecks => ({ oid: checkSuite.commit.oid, checkSuites: { nodes: [checkSuite] }, status: null })),
]);

const FAILED: Partial<Record<string, string>> = {
  FAILURE: "failed", ERROR: "failed", CANCELLED: "was cancelled", TIMED_OUT: "timed out", STARTUP_FAILURE: "couldn’t start", ACTION_REQUIRED: "needs someone to act", STALE: "was given up by GitHub",
};
/** One that passed with a warning: a PR bot's whose words start with it, a status (a success, with no neutral) or Void's app's check (neutral). */
const WARNED = { state: "warned", how: "passed with a warning" } as const;
const warns = (words: string | null | undefined) => !!words?.trimStart().startsWith(WARNING);
const outcome = (conclusion: string | null, words?: string | null): Pick<Check, "state" | "how"> => {
  const how = FAILED[conclusion ?? ""];
  if (how) return { state: "failed", how };
  if (conclusion === "SKIPPED") return { state: "skipped", how: "was skipped" };
  return (conclusion === "NEUTRAL" || conclusion === "SUCCESS") && warns(words) ? WARNED : { state: "passed", how: "passed" };
};
const GOING = { state: "going", how: "is still going" } as const;
/** A check's name is whoever wrote the workflow's, a stranger's on a public pull request: a name in a message, never lines of it. */
const oneLine = (name: string) => name.replace(/\s+/g, " ").slice(0, 120);
/** What it says of itself, in a line; a warning's without the word it starts with, which how it came out says. */
const saidIn = (words: string | null | undefined) => (warns(words) ? words?.trimStart().slice(WARNING.length) : words)?.replace(/\s+/g, " ").trim().slice(0, 300) || null;

/** A suite's checks. One with neither a workflow nor checks is an app's that has nothing to say here (Vercel's stays queued for good): none. */
function checksOf({ status, conclusion, workflowRun, checkRuns }: z.infer<typeof Suite>): Check[] {
  const going = status !== "COMPLETED";
  const runs = (checkRuns?.nodes ?? []).map((run): Check => ({
    name: oneLine(run.name),
    ...(run.status === "COMPLETED" ? outcome(run.conclusion, workflowRun ? null : run.title) : GOING),
    url: run.detailsUrl,
    job: workflowRun ? run.databaseId : null,
    said: workflowRun ? null : saidIn(run.title),
  }));
  if (!workflowRun) return runs;
  // What its jobs here don't say, said by the workflow's own name: it's going though they've ended (more are to start), or it
  // failed though none of them did (it couldn't run at all, or the one that did is past the first 100).
  const own = going ? GOING : outcome(conclusion);
  const said = own.state === "passed" || own.state === "skipped" || runs.some((r) => r.state === own.state);
  return said ? runs : [...runs, { name: oneLine(workflowRun.workflow.name), ...own, url: workflowRun.url, job: null, said: null }];
}

function standingOf({ oid, checkSuites, status }: CommitChecks): Standing {
  const suites = (checkSuites?.nodes ?? []).map((s) => ({ at: s.updatedAt, checks: checksOf(s) })).filter((s) => s.checks.length > 0);
  const statuses = (status?.contexts ?? []).map((c) => ({
    at: c.createdAt,
    checks: [{ name: oneLine(c.context), ...(c.state === "PENDING" || c.state === "EXPECTED" ? GOING : outcome(c.state, c.description)), url: c.targetUrl, job: null, said: saidIn(c.description) }],
  }));
  const all = [...suites, ...statuses];
  const checks = all.flatMap((s) => s.checks);
  const done = checks.length > 0 && !checks.some((c) => c.state === "going");
  const newest = Math.max(0, ...all.map((s) => Date.parse(s.at)));
  return { commit: oid, checks, done, settled: done && Date.now() - newest >= SETTLED_MS };
}

function keyOf(t: CheckTarget): string {
  const repo = `${t.host}/${t.owner}/${t.repo}`;
  if ("pr" in t) return `${repo} #${t.pr}`;
  return "run" in t ? `${repo} run ${t.run}` : `${repo} ${t.at}`;
}

const words = JSON.stringify;
function asked(t: CheckTarget): string {
  if ("run" in t) return `resource(url: ${words(`https://${t.host}/${t.owner}/${t.repo}/actions/runs/${t.run}`)}) { ... on WorkflowRun { checkSuite { commit { oid } ...S } } }`;
  const what = "pr" in t ? `pullRequest(number: ${t.pr}) { commits(last: 1) { nodes { commit { ...C } } } }` : `object(expression: ${words(t.at)}) { ...C }`;
  return `repository(owner: ${words(t.owner)}, name: ${words(t.repo)}) { ${what} }`;
}

/** Where a target's checks stand; null, GitHub has no such thing; or why it couldn't be asked. */
export type Answer = Standing | null | Error;

/** A commit's PR bots on this computer, by name: going (asked for too, whose checks may not be on GitHub yet), and how each done came out, the latest last. */
export interface Reviewed {
  going: string[];
  done: { name: string; state: "passed" | "warned" | "failed" | "canceled" | "none" | "error"; said: string | null; url: string | null }[];
}
/** Where that's from (prBotRuns.ts, which this knows nothing else of); `look`, a project's pull requests looked at, so a push just made is found. */
interface Reviews { of: (commit: string) => Promise<Reviewed>; look: (projectId: string) => Promise<void> }
let reviews: Reviews = { of: async () => ({ going: [], done: [] }), look: async () => {} };
export const countReviews = (from: Reviews): void => void (reviews = from);
/** A project's pull requests looked at now: whether that was in time, or it goes on by itself. */
export const lookForReviews = (projectId: string): Promise<boolean> => Promise.race([reviews.look(projectId).then(() => true, () => false), delay(ASK_MS / 2, false, { ref: false })]);

/** How a review came out, as a check. One canceled is neither: someone stopped it, or a newer commit did. */
const CAME_OUT = {
  passed: { state: "passed", how: "passed" }, warned: WARNED, failed: { state: "failed", how: "failed" }, none: { state: "failed", how: "ended with no verdict" }, error: { state: "failed", how: "couldn’t run" }, canceled: { state: "skipped", how: "was canceled" },
} as const;

/**
 * A commit's checks with its bots' as this computer has them, not as GitHub does: it knows first, and for good (a check that couldn't be ended says
 * Reviewing there, prCheck.ts, and nobody's to wait on it).
 */
async function withReviews(target: CheckTarget, answer: Answer): Promise<Answer> {
  if (!answer || answer instanceof Error || "run" in target) return answer;
  const { going, done } = await reviews.of(answer.commit).catch((): Reviewed => ({ going: [], done: [] }));
  const bots = new Map<string, Check>();
  for (const { name, state, said, url } of done) bots.set(name, { name: oneLine(name), ...CAME_OUT[state], url, job: null, said: saidIn(said), bot: true });
  // One reviewing it again: what it said before isn't how it stands.
  for (const name of going) bots.set(name, { name: oneLine(name), ...GOING, url: null, job: null, said: null, bot: true });
  if (bots.size === 0) return answer;
  // A job of CI's can have a bot's name, and is its own.
  const checks = [...answer.checks.filter((c) => c.job !== null || !bots.has(c.name)), ...bots.values()];
  const isDone = !checks.some((c) => c.state === "going");
  return { ...answer, checks, done: isDone, settled: isDone && answer.settled };
}

/** One request's targets, all on one host. It never throws: what it couldn't ask is each target's own answer. */
async function askTogether(targets: CheckTarget[]): Promise<Answer[]> {
  const host = targets[0]?.host ?? "github.com";
  // A fragment nothing uses is an error of GitHub's.
  const fragments = targets.some((t) => !("run" in t)) ? `${SUITE} ${COMMIT}` : SUITE;
  try {
    const data = await askGitHub(host, `{ ${targets.map((t, i) => `t${i}: ${asked(t)}`).join(" ")} } ${fragments}`, ASK_MS);
    return targets.map((_, i) => {
      const commit = Answered.safeParse(data[`t${i}`]).data;
      return commit ? standingOf(commit) : null;
    });
  } catch (err) {
    const why = err instanceof Error ? err : new Error(String(err));
    return targets.map(() => why);
  }
}

/** Where each stands now, from GitHub: ASK_MS at most. Asked in as many requests as it takes (`together` to one), all at once. */
export async function askChecks(targets: readonly CheckTarget[], together = TOGETHER): Promise<Answer[]> {
  const requests = [...new Set(targets.map((t) => t.host))].flatMap((host) => {
    const all = targets.filter((t) => t.host === host);
    return Array.from({ length: Math.ceil(all.length / together) }, (_, i) => all.slice(i * together, (i + 1) * together));
  });
  const answers = new Map<string, Answer>();
  await Promise.all(requests.map(async (request) => {
    const got = await askTogether(request);
    for (const [i, t] of request.entries()) answers.set(keyOf(t), got[i] ?? null);
  }));
  return Promise.all(targets.map((t) => withReviews(t, answers.get(keyOf(t)) ?? null)));
}

/** What's waited on, told of at each look. */
interface Watch {
  targets: readonly CheckTarget[];
  told: (answers: Answer[]) => void;
}
const watches = new Set<Watch>();
let next: NodeJS.Timeout | null = null;
let looking = false;
let wait = EVERY_MS;
let together = TOGETHER;

async function look(): Promise<void> {
  const now = [...watches];
  const targets = [...new Map(now.flatMap((w) => w.targets.map((t) => [keyOf(t), t] as const))).values()];
  const answers = await askChecks(targets, together);
  // One GitHub can't answer for fails all it's asked with, so each is asked for alone from then on, till all are answered. None
  // answered even so, GitHub can't be reached: the next look waits longer.
  wait = together === 1 && answers.every((a) => a instanceof Error) ? Math.min(wait * 2, SLOWEST_MS) : EVERY_MS;
  together = answers.some((a) => a instanceof Error) ? 1 : TOGETHER;
  const byKey = new Map(targets.map((t, i) => [keyOf(t), answers[i] ?? null]));
  // One stopped as GitHub answered isn't told; one begun since has the next look.
  for (const w of now) if (watches.has(w)) w.told(w.targets.map((t) => byKey.get(keyOf(t)) ?? null));
}

function planLook(): void {
  if (next || looking || watches.size === 0) return;
  next = setTimeout(() => {
    next = null;
    looking = true;
    void look()
      .catch((err: unknown) => console.error("Couldn't look at the checks waited on:", err))
      .finally(() => {
        looking = false;
        planLook();
      });
  }, wait);
  next.unref();
}

/** `told` where `targets` stand at each look from now on, till what this gives is called. */
export function watchChecks(targets: readonly CheckTarget[], told: Watch["told"]): () => void {
  const watch = { targets, told };
  watches.add(watch);
  // GitHub's just answered for it, so looks slowed while it didn't are due again.
  if (wait > EVERY_MS) {
    wait = EVERY_MS;
    if (next) clearTimeout(next);
    next = null;
  }
  planLook();
  return () => {
    watches.delete(watch);
    if (watches.size > 0 || !next) return;
    clearTimeout(next);
    next = null;
    wait = EVERY_MS;
  };
}
