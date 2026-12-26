import { realpathSync } from "node:fs";
import path from "node:path";
import type { Review, ReviewRun, Thread, WorktreesFolder } from "../shared/types";
import type { ReviewAccess } from "./agent/context";
import { dataFile, store } from "./data";
import type { Handlers } from "./ipc";
import * as repoReviewers from "./repoReviewers";

/**
 * The PR reviewers' reviews (review-runs.json; docs/design.md, PR reviewers), oldest first: each a reviewer's run of a commit
 * in a task, one of its chats' (prReviews.ts runs them), its verdict and feedback, and its review chat: a thread of its own,
 * kept out of the state's threads (Thread.reviewRun), in a worktree of its own off the commit (in the app's folder) till it's
 * done.
 */
const file = dataFile<ReviewRun[]>("review-runs.json", () => []);
/** The commits each reviewer reviewed in tasks deleted since (`keyOf` each), their runs gone with them. */
const forgotten = dataFile<string[]>("reviewed-commits.json", () => []);

export const list = (): Promise<ReviewRun[]> => file.read();

/** What a reviewer reviews once: a commit (by its sha), whichever branches have it. */
export const keyOf = (reviewerId: string, sha: string): string => `${reviewerId} ${sha}`;

/** The commits each reviewer has reviewed or is reviewing (`keyOf` each): `runs`', and those in tasks deleted since. */
export async function reviewed(runs: ReviewRun[]): Promise<Set<string>> {
  return new Set([...(await forgotten.read()), ...runs.map((r) => keyOf(r.reviewerId, r.commit.sha))]);
}

export async function add(...runs: ReviewRun[]): Promise<void> {
  await file.change((all) => [...all, ...runs]);
}

/** Its verdict, as `change` has it of the one before. */
export async function judge(id: string, change: (was: Review) => Review): Promise<void> {
  await file.change((all) => all.map((r) => (r.id === id ? { ...r, review: change(r.review) } : r)));
}

/** A task's, gone with it (its worktree deleted): their chats too. That they were is kept, so none's reviewed again (`reviewed`). */
export async function forget(task: string): Promise<void> {
  const gone = (await list()).filter((r) => r.task === task);
  if (gone.length === 0) return;
  await forgotten.change((keys) => [...new Set([...keys, ...gone.map((r) => keyOf(r.reviewerId, r.commit.sha))])]);
  await file.change((all) => all.filter((r) => r.task !== task));
  for (const run of gone) await store.deleteThread(run.chat);
}

const FOLDER = "review-worktrees";

/** Where reviews' worktrees are made: the app's own folder, never shown as a project's worktrees (state.ts). */
export const worktreesFolder = (): WorktreesFolder => ({ path: path.join(store.dir, FOLDER), custom: false });

let roots: string[] | null = null;
/** A review's worktree: in that folder, as the app names it or as git lists it (its real path). */
export function isReviewWorktree(worktreePath: string): boolean {
  if (!roots) {
    const real = (() => {
      try {
        return realpathSync(store.dir);
      } catch {
        return store.dir;
      }
    })();
    roots = [...new Set([store.dir, real])].map((dir) => path.join(dir, FOLDER) + path.sep);
  }
  return roots.some((root) => worktreePath.startsWith(root));
}

/**
 * A review chat's reply's: the worktree where it tests its commit, its reviewer's instructions (its system prompt), and the
 * commit; its verdict kept on the chat till the review's done (prReviews.ts finish), then its run's.
 */
export async function access(chat: Thread): Promise<ReviewAccess> {
  const run = (await list()).find((r) => r.id === chat.reviewRun);
  if (run?.review.state !== "running" || !chat.worktreePath || !isReviewWorktree(chat.worktreePath)) throw new Error("This review no longer has an active worktree.");
  const reviewer = (await repoReviewers.list()).find((r) => r.id === run.reviewerId);
  return {
    cwd: chat.worktreePath,
    instructions: reviewer?.instructions ?? "",
    commit: run.commit,
    record: (review) => store.update(chat.id, (t) => void (t.review = review)),
  };
}

export const reviewRunHandlers = {
  reviewChat: async (runId) => {
    const run = (await list()).find((r) => r.id === runId);
    return (run && (await store.thread(run.chat))?.messages) ?? [];
  },
} satisfies Partial<Handlers>;
