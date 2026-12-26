import { isDeepStrictEqual } from "node:util";
import { GIT_MS } from "./children";
import { emit } from "./ipc";
import { timeLimited } from "./timeLimit";

/**
 * How long the board waits for what git says of a project's folder: far more than it takes, even on a busy computer. The rest
 * of the board waits with it, and every chat's save behind the board (layout.ts serialized).
 */
const WAIT_MS = 3_000;
/** How long once git's been late about the folder, till it's in time again. */
const LATE_WAIT_MS = 500;

/** The folders git was late about, each with what it was late to say last (its `known`): that in time again, the folder is. */
const late = new Map<string, unknown>();

/**
 * `ask`'s answer about a folder; if it isn't in time (git's stuck there, as on a drive that's gone), its last one, undefined
 * with none yet. A late one is neither waited for nor asked for again till it's over: then the page is told, to read the board
 * again.
 */
export function lastKnown<Args extends [folder: string, ...rest: unknown[]], T>(ask: (...args: Args) => Promise<T>) {
  const known = new Map<string, T>();
  /** The wait for each being asked now, over once it's late; and those asked for again meanwhile. */
  const asking = new Map<string, Promise<void>>();
  const again = new Set<string>();
  const answered = async (key: string, args: Args, wait: AbortSignal): Promise<void> => {
    let news: boolean;
    do {
      again.delete(key);
      const began = performance.now();
      const answer = await ask(...args).then((said) => ({ said }), () => null);
      // Past git's own limit it's an error, or a guess (worktreesOf, repoDefaultBranch), not what git said.
      const stuck = !answer || performance.now() - began >= GIT_MS;
      news = stuck || !isDeepStrictEqual(answer.said, known.get(key));
      if (!stuck) known.set(key, answer.said);
      // Asked for again meanwhile, it's asked once more: this may be from before then.
    } while (!news && wait.aborted && again.has(key));
    asking.delete(key);
    // Not for what the board has already: where git's only slow, it'd be read over and over.
    if (news && wait.aborted) emit("state:changed");
  };
  const waited = async (key: string, args: Args): Promise<void> => {
    const [folder] = args;
    try {
      await timeLimited(late.has(folder) ? LATE_WAIT_MS : WAIT_MS, "Git is late.", (wait) => answered(key, args, wait));
      if (late.get(folder) === known) late.delete(folder);
    } catch {
      late.set(folder, known);
    }
  };
  return async (...args: Args): Promise<T | undefined> => {
    const key = JSON.stringify(args);
    if (asking.has(key)) again.add(key);
    else asking.set(key, waited(key, args));
    await asking.get(key);
    // A copy: the board changes the worktrees it's given.
    return structuredClone(known.get(key));
  };
}
