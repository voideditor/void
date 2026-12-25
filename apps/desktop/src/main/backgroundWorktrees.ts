import { realpathSync } from "node:fs";
import path from "node:path";
import type { Thread, Worktree } from "../shared/types";
import * as data from "./data";
import { createWorktree, deleteWorktree, listWorktrees, projectRoot } from "./git";
import { branchName } from "./messages";

/**
 * Background agents' own worktrees (start_background_agent's worktree "new"; docs/design.md, Agents): each off the last commit
 * of its parent's worktree, in the app's own folder (<data>/background-worktrees/<its chat>/…), so never shown as a project's
 * worktrees (state.ts). It lives as long as its chat, as an agent's branch does: its parent merges its
 * branch to take its work; it goes, branch and all, when its chat's deleted.
 */

const FOLDER = "background-worktrees";
/** Where an earlier version's review bots each read a commit, in a worktree gone once they were done: one the app quit on may still be there. */
const REVIEWS = "review-worktrees";

const roots = new Map<string, string[]>();
/** One of the app's own folders, as the app names it and as git lists it (its real path). */
function rootsOf(folder: string): string[] {
  let found = roots.get(folder);
  if (!found) {
    const dir = data.store.dir;
    const real = (() => {
      try {
        return realpathSync(dir);
      } catch {
        return dir;
      }
    })();
    found = [...new Set([dir, real])].map((d) => path.join(d, folder) + path.sep);
    roots.set(folder, found);
  }
  return found;
}
const isIn = (folder: string, worktreePath: string): boolean => rootsOf(folder).some((root) => worktreePath.startsWith(root));

/** A background agent's worktree, by its path. */
export const isBackgroundWorktree = (worktreePath: string): boolean => isIn(FOLDER, worktreePath);
/** A worktree in the app's own folders, by its path, so none of a project's: a background agent's, or one a review left. */
export const isAppsWorktree = (worktreePath: string): boolean => isBackgroundWorktree(worktreePath) || isIn(REVIEWS, worktreePath);

/** A new worktree for the background agent whose chat's `chat`, off the last commit of `from` (its parent's worktree), named after `title`. */
export async function backgroundWorktree(chat: string, from: string, title: string): Promise<Worktree> {
  const repo = await projectRoot(from);
  const folder = { path: path.join(data.store.dir, FOLDER, chat), custom: false };
  return createWorktree(repo, branchName(title), folder, { from, mode: await data.store.worktreeMode() });
}

/** A chat deleted: a background agent's, its own worktree goes too, branch and all. */
export async function forgetBackgroundWorktrees(thread: Thread, repo: string | null | undefined): Promise<void> {
  if (!repo) return;
  const mine = rootsOf(FOLDER).map((root) => path.join(root, thread.id) + path.sep);
  const kept = (await listWorktrees(repo).catch((): Worktree[] => [])).filter((w) => mine.some((dir) => w.path.startsWith(dir)));
  for (const worktree of kept) await deleteWorktree(repo, worktree).catch((err: unknown) => console.error("A background agent's worktree couldn't be deleted:", err));
}
