import type { Fork } from "../shared/types";
import { filesOf, git as made } from "./checkpoints";
import { store } from "./data";
import { git } from "./git";
import { serialized } from "./layout";

/**
 * Where a worktree's work starts (docs/design.md, Line counts), kept as Void makes it (Layout.forks, Worktree.fork), so what
 * it's done since is what its every count says: the branch it's made off, the commit it's made at, and an agent's files as
 * it's made (a copy of its task's, uncommitted changes too), a commit on that one, so they aren't its own work.
 */

/** The branch a worktree's on; null, a detached HEAD. */
export const branchAt = (dir: string): Promise<string | null> => git(dir, "symbolic-ref", "--quiet", "--short", "HEAD").then((out) => out.trim() || null, () => null);

/**
 * A worktree just made, off `branch`: where its work starts, at its HEAD; `files`, one made off another worktree (copied
 * with its uncommitted changes), its files as they are too (a commit on its HEAD if some aren't committed, kept by a ref of
 * its own, refs/void/forks/<commit>, so git keeps it). Null if git can't say: its counts are then from where its branch left
 * the one it was made off, as git tells it.
 */
export async function forkOf(worktree: string, branch: string | null, files = false): Promise<Fork | null> {
  try {
    const at = (await git(worktree, "rev-parse", "--verify", "HEAD^{commit}")).trim();
    const copy = files ? await filesAt(worktree, at) : null;
    return { branch, at, ...(copy && { files: copy }) };
  } catch {
    return null;
  }
}

/** Its files as a commit on `at`, unless they're `at`'s own. */
async function filesAt(worktree: string, at: string): Promise<string | null> {
  const [{ tree }, its] = await Promise.all([filesOf(worktree), git(worktree, "rev-parse", `${at}^{tree}`).then((out) => out.trim())]);
  if (tree === its) return null;
  const commit = await made(worktree, ["commit-tree", tree, "-p", at, "-m", "Void: a worktree's files as it was made"]);
  await made(worktree, ["update-ref", `refs/void/forks/${commit}`, commit]);
  return commit;
}

/** Where a worktree's work starts, kept (none: forgotten, for one it couldn't say). */
export function keepFork(worktree: string, fork: Fork | null): Promise<void> {
  return serialized(async () => {
    const layout = await store.layout();
    if (fork) layout.forks[worktree] = fork;
    else delete layout.forks[worktree];
    await store.saveLayout(layout);
  });
}
