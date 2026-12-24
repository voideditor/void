/** A project's PR reviewer: a row of pr_bots (supabase/migrations/20261209000000_orgs_tasks_bots.sql). */
export interface Reviewer {
  id: string;
  project_id: string;
  name: string;
  /** What it checks for. */
  system_prompt: string;
  enabled: boolean;
}

export type RunStatus = "queued" | "running" | "passed" | "failed" | "errored" | "skipped";

/** A PR reviewer's review of one commit of a pull request: a row of pr_bot_runs. */
export interface Run {
  id: string;
  bot_id: string;
  project_id: string;
  charged_to: string | null;
  /** As projects.repo: "github.com/owner/name". */
  repo: string;
  pr_number: number;
  pr_title: string | null;
  head_sha: string;
  installation_id: number | null;
  status: RunStatus;
  review_verdict: "pass" | "fail" | null;
  summary: string | null;
  comment: string | null;
  comment_url: string | null;
  check_run_id: number | null;
  error: string | null;
  model: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  credits: number | null;
  attempt: number;
  queued_at: string;
  started_at: string | null;
  finished_at: string | null;
}

/** A run with its reviewer, as the runner reads it (null once the reviewer's gone, which takes its runs with it). */
export type RunWithReviewer = Run & { reviewer: Reviewer | null };

/** A run as the webhook adds it; the database fills in the rest. */
export type NewRun = Pick<Run, "bot_id" | "project_id" | "charged_to" | "repo" | "pr_number" | "pr_title" | "head_sha" | "installation_id">;

/** An enabled PR reviewer of a project with the pull request's repository, in an org of its author's (pr_bots_for()). */
export interface ReviewerMatch {
  bot_id: string;
  project_id: string;
  name: string;
  charged_to: string;
  /**
   * The verified GitHub logins of the people behind it: its project's creator and its last editor, null for one with no
   * verified GitHub account. It runs only if each of them can read the repository.
   */
  readers: (string | null)[];
  reader_ids: (number | null)[];
}
