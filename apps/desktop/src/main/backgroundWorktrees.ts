import { realpathSync } from "node:fs";
import path from "node:path";
import type { Thread, Worktree } from "../shared/types";
import * as data from "./data";
import { createWorktree, deleteWorktree, git, listWorktrees, projectRoot } from "./git";
import { branchName } from "./messages";

/**
 * Background agents' own worktrees (start_background_agent's worktree "new"; docs/design.md, A chat's messages): each off the
 * last commit of the worktree of the chat that started it, in the app's own folder (<data>/background-worktrees/<chat>/…), so
 * never shown as a project's worktrees (state.ts), as reviews' aren't. Once its run ends, one it changed nothing in is deleted;
 * one it did is kept, its branch for that chat's agent to merge, till that chat's deleted.
 */

const FOLDER = "background-worktrees";

/** A background agent's own worktree: its repository, itself, and the commit it was made off. */
export type BackgroundWorktree = { repo: string; worktree: Worktree; base: string };

let roots: string[] | null = null;
/** The folder they're made in, as the app names it and as git lists it (its real path). */
function rootsOf(): string[] {
  if (!roots) {
    const dir = data.store.dir;
    const real = (() => {
      try {
        return realpathSync(dir);
      } catch {
        return dir;
      }
    })();
    roots = [...new Set([dir, real])].map((d) => path.join(d, FOLDER) + path.sep);
  }
  return roots;
}

/** A background agent's worktree, by its path. */
export const isBackgroundWorktree = (worktreePath: string): boolean => rootsOf().some((root) => worktreePath.startsWith(root));

/** A new worktree for a background agent of `chat`'s, off the last commit of `from` (that chat's worktree), named after `title`. */
export async function backgroundWorktree(chat: string, from: string, title: string): Promise<BackgroundWorktree> {
  const repo = await projectRoot(from);
  const folder = { path: path.join(data.store.dir, FOLDER, chat), custom: false };
  const worktree = await createWorktree(repo, branchName(title), folder, { from, mode: await data.store.worktreeMode() });
  return { repo, worktree, base: (await git(worktree.path, "rev-parse", "HEAD")).trim() };
}

/** Whether it's still there to go on in (a follow-up's): kept, not deleted since. */
export async function stillThere(made: BackgroundWorktree): Promise<boolean> {
  return (await listWorktrees(made.repo).catch((): Worktree[] => [])).some((w) => w.path === made.worktree.path);
}

/**
 * Its run ended: what it left, said after its report (none, if it changed nothing: then it's deleted); kept, its branch to
 * merge, and how many commits and uncommitted files it has.
 */
export async function settle(made: BackgroundWorktree): Promise<string> {
  const { worktree, base } = made;
  const [ahead, status] = await Promise.all([git(worktree.path, "rev-list", "--count", `${base}..HEAD`).catch(() => "0"), git(worktree.path, "status", "--porcelain").catch(() => "")]);
  const commits = Number(ahead.trim()) || 0;
  const uncommitted = status.split("\n").filter(Boolean).length;
  if (commits === 0 && uncommitted === 0) {
    await deleteWorktree(made.repo, worktree).catch((err: unknown) => console.error("A background agent's worktree couldn't be deleted:", err));
    return "";
  }
  const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  return `[Its worktree, kept: ${worktree.path}, on branch ${worktree.branch ?? worktree.label} (${counted(commits, "commit")}, ${counted(uncommitted, "uncommitted file")}). Merge that branch to take its work.]`;
}

/** A chat deleted: the worktrees its background agents kept go too. */
export async function forgetBackgroundWorktrees(thread: Thread, repo: string | null | undefined): Promise<void> {
  if (!repo) return;
  const mine = rootsOf().map((root) => path.join(root, thread.id) + path.sep);
  const kept = (await listWorktrees(repo).catch((): Worktree[] => [])).filter((w) => mine.some((dir) => w.path.startsWith(dir)));
  for (const worktree of kept) await deleteWorktree(repo, worktree).catch((err: unknown) => console.error("A background agent's worktree couldn't be deleted:", err));
}
