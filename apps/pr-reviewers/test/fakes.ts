import { GitHubError, type GitHub, type PullRequest } from "../src/github";
import type { Store } from "../src/supabase";
import type { NewRun, Reviewer, ReviewerMatch, Run, RunWithReviewer } from "../src/types";

/** A store in memory, as the database would keep the runner's rows (pr_bots_for() answering with `matches`). */
export function fakeStore(matches: ReviewerMatch[] = [], reviewers: Reviewer[] = []) {
  const runs: Run[] = [];
  const updates: { id: string; change: Partial<Run> }[] = [];
  const withReviewer = (run: Run): RunWithReviewer => ({ ...run, reviewer: reviewers.find((r) => r.id === run.bot_id) ?? null });
  const store: Store = {
    reviewersFor: async () => matches,
    async addRuns(added: NewRun[]) {
      for (const run of added) {
        if (runs.some((r) => r.bot_id === run.bot_id && r.head_sha === run.head_sha)) continue;
        runs.push(newRun({ ...run, id: `run-${runs.length + 1}` }));
      }
    },
    waitingRuns: async (reviewerIds, headSha) => runs.filter((run) => reviewerIds.includes(run.bot_id) && run.head_sha === headSha && run.status === "queued").map(withReviewer),
    async claimRun(id, model, staleBefore) {
      const run = runs.find((r) => r.id === id);
      if (!run || !(run.status === "queued" || (run.status === "running" && run.started_at && run.started_at < staleBefore))) return null;
      Object.assign(run, { status: "running", model, started_at: new Date().toISOString() });
      return withReviewer(run);
    },
    reserveCall: async () => true,
    async updateRun(id, change) {
      updates.push({ id, change });
      Object.assign(runs.find((r) => r.id === id)!, change);
    },
  };
  return { store, runs, updates };
}

export function newRun(run: Partial<Run> & Pick<Run, "id" | "bot_id">): Run {
  return {
    project_id: "project-1",
    charged_to: "ada",
    repo: "github.com/acme/app",
    pr_number: 12,
    pr_title: "Add a parser",
    head_sha: "sha-1",
    installation_id: 77,
    status: "queued",
    review_verdict: null,
    summary: null,
    comment: null,
    comment_url: null,
    check_run_id: null,
    error: null,
    model: null,
    input_tokens: null,
    output_tokens: null,
    credits: null,
    attempt: 0,
    queued_at: new Date().toISOString(),
    started_at: null,
    finished_at: null,
    ...run,
  };
}

export function reviewer(id: string, name: string, enabled = true): Reviewer {
  return { id, project_id: "project-1", name, system_prompt: `Check ${name.toLowerCase()}.`, enabled };
}

/**
 * GitHub in memory: a pull request, its diff, who can read its repository, and what was done on it. `access` has each login's
 * permission on the repository, or the error asking for it gets; GitHub doesn't know a login that isn't in it (404).
 */
export function fakeGitHub(pr: Partial<PullRequest> = {}, access: Record<string, string | Error> = {}) {
  const done: {
    permissions: string[];
    checks: { name: string; headSha: string; runId: string }[];
    finished: { checkId: number; conclusion: string; title: string; summary: string }[];
    comments: string[];
  } = { permissions: [], checks: [], finished: [], comments: [] };
  const github: GitHub = {
    pull: async (_repo, number) => ({
      number,
      title: "Add a parser",
      body: "It parses.",
      state: "open",
      html_url: `https://github.com/acme/app/pull/${number}`,
      user: { login: "ada", id: 4242 },
      head: { ref: "parser", sha: "sha-1" },
      base: { ref: "main" },
      ...pr,
    }),
    diff: async () => "diff --git a/p.ts b/p.ts\n+parse()\n",
    async permission(_repo, login) {
      done.permissions.push(login);
      // A login, whatever its case, as GitHub has it.
      const known = Object.keys(access).find((name) => name.toLowerCase() === login.toLowerCase());
      const answer = known ? access[known] : new GitHubError(404, `GitHub: GET /repos/acme/app/collaborators/${login}/permission answered 404: Not Found`);
      if (answer instanceof Error) throw answer;
      return answer;
    },
    async startCheck(_repo, name, headSha, runId) {
      done.checks.push({ name, headSha, runId });
      return 1000 + done.checks.length;
    },
    async finishCheck(_repo, checkId, conclusion, title, summary) {
      done.finished.push({ checkId, conclusion, title, summary });
    },
    async comment(_repo, number, body) {
      done.comments.push(body);
      return `https://github.com/acme/app/pull/${number}#issuecomment-${done.comments.length}`;
    },
  };
  return { github, done };
}
