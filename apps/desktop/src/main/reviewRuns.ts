import { realpathSync } from "node:fs";
import path from "node:path";
import type { Review, ReviewRun, Thread, WorktreesFolder } from "../shared/types";
import type { ReviewAccess } from "./agent/context";
import { dataFile, store } from "./data";
import type { Handlers } from "./ipc";
import { learningsOf } from "./botLearnings";

/**
 * The PR bots' reviews here (review-runs.json; docs/design.md, PR bots), oldest first: each a bot's run of a commit of a pull
 * request (prBotRuns.ts runs them), its verdict, feedback and comment, and its review chat: a thread of its own, kept out of the
 * state's threads (Thread.reviewRun), in a worktree of its own at the commit (in the app's folder) till it's done.
 */
const file = dataFile<ReviewRun[]>("review-runs.json", () => []);
/** The commits each bot reviewed in sessions deleted since, from when their runs went with them (`keyOf` each). */
const forgotten = dataFile<string[]>("reviewed-commits.json", () => []);

export const list = (): Promise<ReviewRun[]> => file.read();

/** Those a person stopped, by what ends each, as their Stop leaves them: shown so at once, never waited on (docs/design.md, a stopped reply). */
const STOPPED: Review = { state: "canceled", by: "you" };
const stops = new Map<string, { at: number; end: Promise<void> }>();
/** One stopped, `end` ending it with what its Stop leaves; pressed again, or run again (prBotRuns.ts), that same end is what's waited on. One that fails is as it was. */
export function stopping(id: string, end: (verdict: Review) => Promise<void>): Promise<void> {
  const was = stops.get(id);
  if (was) return was.end;
  const ending = end(STOPPED).catch((err: unknown) => {
    stops.delete(id);
    throw err;
  });
  stops.set(id, { at: Date.now(), end: ending });
  return ending;
}
export const stopOf = (id: string): Promise<void> | undefined => stops.get(id)?.end;
/** As the app shows them; `list` has them as they are, going till they're ended (prBotRuns.ts finish). */
export const shown = async (): Promise<ReviewRun[]> => (await list()).map((r) => {
  const stop = r.review.state === "running" ? stops.get(r.id) : undefined;
  return stop ? { ...r, review: STOPPED, ending: true, ended: stop.at } : r;
});

/** What a bot reviews once: a commit (by its sha), whichever pull requests have it. */
export const keyOf = (reviewerId: string, sha: string): string => `${reviewerId} ${sha}`;

/** The commits each bot has reviewed or is reviewing (`keyOf` each), but those asked for again since. */
export async function reviewed(runs: ReviewRun[]): Promise<Set<string>> {
  return new Set([...(await forgotten.read()), ...runs.flatMap((r) => (r.again ? [] : [keyOf(r.reviewerId, r.commit.sha)]))]);
}

export async function add(...runs: ReviewRun[]): Promise<void> {
  await file.change((all) => [...all, ...runs]);
}

/** One changed: as it now is, or none, it's gone. */
export async function change(id: string, edit: (was: ReviewRun) => ReviewRun): Promise<ReviewRun | undefined> {
  return (await file.change((all) => all.map((r) => (r.id === id ? edit(r) : r)))).find((r) => r.id === id);
}

/** A commit to be reviewed again, by hand: its bot's earlier runs of it stay, no longer in the way. */
export async function again(reviewerId: string, sha: string): Promise<void> {
  const key = keyOf(reviewerId, sha);
  await forgotten.change((keys) => keys.filter((k) => k !== key));
  await file.change((all) => all.map((r) => (keyOf(r.reviewerId, r.commit.sha) === key ? { ...r, again: true as const } : r)));
}

/** A session's folder deleted: its bots' runs stay, their pull requests theirs to open, but none of them that session's. */
export const apart = (task: string) => file.change((all) => all.map((r) => (r.task === task ? { ...r, task: null } : r)));

/** A bot deleted: its runs, and their chats. */
export async function forgetBot(reviewerId: string): Promise<void> {
  const gone = (await list()).filter((r) => r.reviewerId === reviewerId && r.review.state !== "running");
  if (gone.length === 0) return;
  const ids = new Set(gone.map((r) => r.id));
  await file.change((all) => all.filter((r) => !ids.has(r.id)));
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
 * A review chat's reply's: the worktree it reads its pull request in, its bot's instructions as it began (its system prompt), and what
 * it's told it learned before; its verdict kept on the chat till the review's done (prBotRuns.ts finish), then its run's.
 */
export async function access(chat: Thread): Promise<ReviewAccess> {
  const run = (await list()).find((r) => r.id === chat.reviewRun);
  if (run?.review.state !== "running" || !run.pr || !run.from || !chat.worktreePath || !isReviewWorktree(chat.worktreePath)) throw new Error("This review no longer has an active worktree.");
  return {
    cwd: chat.worktreePath,
    bot: { id: run.reviewerId, name: run.reviewer },
    instructions: run.instructions ?? "",
    pr: run.pr,
    range: { from: run.from, to: run.commit.sha },
    learnings: await learningsOf(run.reviewerId).catch(() => []),
    record: (review) => store.update(chat.id, (t) => void (t.review = review)),
  };
}

export const reviewRunHandlers = {
  reviewChat: async (runId) => {
    const run = (await list()).find((r) => r.id === runId);
    return (run && (await store.thread(run.chat))?.messages) ?? [];
  },
} satisfies Partial<Handlers>;
