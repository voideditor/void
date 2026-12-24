import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseSecret } from "./secrets";
import type { ReviewerMatch, NewRun, Run, RunWithReviewer } from "./types";

/** The runner's rows in Supabase (supabase/migrations/20261209000000_orgs_tasks_bots.sql), read and written as the service role. */
export interface Store {
  /** The enabled PR reviewers of the projects with this repository in the orgs of the pull request's author, by their GitHub account. */
  reviewersFor(repo: string, authorGitHubId: number): Promise<ReviewerMatch[]>;
  /** Adds eligible runs. The database skips duplicates and runs outside the queue budget. */
  addRuns(runs: NewRun[]): Promise<void>;
  /** These reviewers' runs for the commit that haven't started: new, or from an earlier delivery of the webhook. */
  waitingRuns(reviewerIds: string[], headSha: string): Promise<RunWithReviewer[]>;
  /** Only a queued run or one with an expired worker lease may be taken. */
  claimRun(id: string, model: string, staleBefore: string): Promise<RunWithReviewer | null>;
  /** A slot for exactly one Bedrock request, including any retry or follow-up. */
  reserveCall(id: string): Promise<boolean>;
  updateRun(id: string, change: Partial<Run>): Promise<void>;
}

const RUN_WITH_REVIEWER = "*, reviewer:pr_bots(id, project_id, name, system_prompt, enabled)";

let client: Promise<SupabaseClient> | undefined;

/** Supabase as the service role (its key from the Supabase secret), made once for the function's life. */
export function serviceClient(): Promise<SupabaseClient> {
  client ??= supabaseSecret().then(
    (secret) => createClient(secret.url, secret.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }),
    (error) => {
      client = undefined;
      throw error;
    },
  );
  return client;
}

/** The store, on Supabase: its client's made when it's first needed. */
export function supabaseStore(client: () => Promise<SupabaseClient> = serviceClient): Store {
  const ok = <T>(response: { data: T; error: { message: string } | null }): T => {
    if (response.error) throw new Error(`Supabase: ${response.error.message}`);
    return response.data;
  };
  return {
    async reviewersFor(repo, authorGitHubId) {
      return (ok(await (await client()).rpc("pr_bots_for", { repo, author_github_id: authorGitHubId })) as ReviewerMatch[] | null) ?? [];
    },
    async addRuns(runs) {
      if (runs.length) ok(await (await client()).from("pr_bot_runs").upsert(runs, { onConflict: "bot_id,head_sha", ignoreDuplicates: true }));
    },
    async waitingRuns(reviewerIds, headSha) {
      if (!reviewerIds.length) return [];
      const db = await client();
      return (ok(await db.from("pr_bot_runs").select(RUN_WITH_REVIEWER).in("bot_id", reviewerIds).eq("head_sha", headSha).eq("status", "queued")) as RunWithReviewer[] | null) ?? [];
    },
    async claimRun(id, model, staleBefore) {
      const db = await client();
      return ok(await db.from("pr_bot_runs")
        .update({ status: "running", started_at: new Date().toISOString(), model })
        .eq("id", id).or(`status.eq.queued,and(status.eq.running,started_at.lt.${staleBefore})`)
        .select(RUN_WITH_REVIEWER).maybeSingle()) as RunWithReviewer | null;
    },
    async reserveCall(id) {
      return ok(await (await client()).rpc("reserve_pr_review_call", { run_id: id })) === true;
    },
    async updateRun(id, change) {
      ok(await (await client()).from("pr_bot_runs").update(change).eq("id", id));
    },
  };
}
